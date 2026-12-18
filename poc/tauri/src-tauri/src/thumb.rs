//! サムネイル生成 (256px の JPEG)。キャッシュは <userData>/thumbnails/<md5 先頭 2 文字>/<md5>.jpg。
//! 既存の Electron 版と同じく fast 経路は Windows の Shell サムネイル API + アンシャープ。
//! 失敗したとき (非 Windows を含む) は image crate のデコードに落とす。

use std::fs;
use std::path::PathBuf;
use std::time::UNIX_EPOCH;

use md5::{Digest, Md5};

use crate::state::AppState;

pub const THUMB_SIZE: u32 = 256;
const JPEG_QUALITY: u8 = 80;

fn cache_root(state: &AppState) -> PathBuf {
    state.user_data.join("thumbnails")
}

fn cache_key(filepath: &str, len: u64, mtime_nanos: u128) -> String {
    let mut hasher = Md5::new();
    hasher.update(format!("{filepath}|{len}|{mtime_nanos}|fast-v2").as_bytes());
    let digest = hasher.finalize();
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(windows)]
fn generate_fast(filepath: &str) -> Result<image::RgbImage, String> {
    // Shell は SIIGBF_RESIZETOFIT で縦横比を保ったまま最大 256px に収めた画像を返す。
    // 正方形への引き伸ばしはしない (表示側の object-cover が正方形に収める)。
    let raw = crate::wic::shell_thumbnail(filepath, THUMB_SIZE)?;
    Ok(crate::wic::sharpen(&raw, crate::wic::SHARPEN_SIGMA, crate::wic::SHARPEN_AMOUNT))
}

/** 縦横比を保って size x size を覆う大きさに拡大縮小し、中央で正方形に切り抜く
 *  (Electron 版 sharp の `fit: 'cover', position: 'center'` と同じ) */
fn fit_cover(image: &image::RgbImage, size: u32) -> image::RgbImage {
    let (w, h) = (image.width(), image.height());
    if w == 0 || h == 0 {
        return image::RgbImage::new(size, size);
    }
    let scale = (size as f32 / w as f32).max(size as f32 / h as f32);
    let rw = ((w as f32 * scale).round() as u32).max(size);
    let rh = ((h as f32 * scale).round() as u32).max(size);
    let resized = image::imageops::resize(image, rw, rh, image::imageops::FilterType::Lanczos3);
    let x = (rw - size) / 2;
    let y = (rh - size) / 2;
    image::imageops::crop_imm(&resized, x, y, size, size).to_image()
}

fn generate_slow(filepath: &str) -> Result<image::RgbImage, String> {
    let reader = image::ImageReader::open(filepath)
        .map_err(|e| format!("open: {e}"))?
        .with_guessed_format()
        .map_err(|e| format!("guess: {e}"))?;
    let image = reader.decode().map_err(|e| format!("decode: {e}"))?;
    let rgb = image.to_rgb8();
    Ok(fit_cover(&rgb, THUMB_SIZE))
}

fn generate_thumbnail(filepath: &str) -> Result<Vec<u8>, String> {
    #[cfg(windows)]
    let thumb = match generate_fast(filepath) {
        Ok(thumb) => thumb,
        Err(err) => {
            crate::dlog!("[Thumb] shell thumbnail failed ({err}); falling back to decode: {filepath}");
            generate_slow(filepath)?
        }
    };
    #[cfg(not(windows))]
    let thumb = generate_slow(filepath)?;

    let mut out = Vec::new();
    let mut encoder = image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY);
    encoder.encode_image(&thumb).map_err(|e| format!("encode: {e}"))?;
    Ok(out)
}

pub fn load_or_create(state: &AppState, filepath: &str) -> Result<Vec<u8>, String> {
    let meta = fs::metadata(filepath).map_err(|e| format!("stat: {e}"))?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let key = cache_key(filepath, meta.len(), mtime);
    let dir = cache_root(state).join(&key[..2]);
    let cache_file = dir.join(format!("{key}.jpg"));

    if let Ok(bytes) = fs::read(&cache_file) {
        return Ok(bytes);
    }

    // 同じ画像を同時に要求されても 1 回だけ作る
    let lock = state.thumb_lock(&key);
    let _guard = lock.lock().unwrap();
    if let Ok(bytes) = fs::read(&cache_file) {
        return Ok(bytes);
    }

    let started = std::time::Instant::now();
    let bytes = generate_thumbnail(filepath)?;
    let _ = fs::create_dir_all(&dir);
    let tmp = dir.join(format!("{key}.jpg.tmp"));
    fs::write(&tmp, &bytes).map_err(|e| format!("write tmp: {e}"))?;
    fs::rename(&tmp, &cache_file).map_err(|e| format!("rename: {e}"))?;
    crate::dlog!("[Thumb] {} ({} ms, {} bytes)", filepath, started.elapsed().as_millis(), bytes.len());
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    #[test]
    fn fit_cover_crops_wide_image_without_distortion() {
        // 左半分が赤、右半分が青の横長画像。縦横比を保って中央で正方形に切り抜く
        let mut src = image::RgbImage::from_pixel(400, 200, Rgb([255, 0, 0]));
        for y in 0..200 {
            for x in 200..400 {
                src.put_pixel(x, y, Rgb([0, 0, 255]));
            }
        }
        let out = fit_cover(&src, 256);
        assert_eq!(out.dimensions(), (256, 256));
        // 中央の 256px には元の x=72..328 が入る。左側は赤、右側は青、中央の境目も残る
        // (Lanczos のリンギングがあるので端の近くだけ範囲で見る)
        let left = out.get_pixel(10, 128);
        let right = out.get_pixel(245, 128);
        assert!(left[0] > 230 && left[2] < 30, "left = {left:?}");
        assert!(right[2] > 230 && right[0] < 30, "right = {right:?}");
        let mid_left = out.get_pixel(100, 128);
        let mid_right = out.get_pixel(156, 128);
        assert!(mid_left[0] > mid_left[2], "mid_left = {mid_left:?}");
        assert!(mid_right[2] > mid_right[0], "mid_right = {mid_right:?}");
    }

    #[test]
    fn fit_cover_crops_tall_image_without_distortion() {
        let mut src = image::RgbImage::from_pixel(200, 400, Rgb([0, 255, 0]));
        for y in 200..400 {
            for x in 0..200 {
                src.put_pixel(x, y, Rgb([0, 0, 255]));
            }
        }
        let out = fit_cover(&src, 256);
        assert_eq!(out.dimensions(), (256, 256));
        assert_eq!(*out.get_pixel(128, 0), Rgb([0, 255, 0]));
        assert_eq!(*out.get_pixel(128, 255), Rgb([0, 0, 255]));
    }
}
