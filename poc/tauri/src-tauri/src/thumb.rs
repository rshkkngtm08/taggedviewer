//! サムネイル生成 (256px の JPEG)。キャッシュは <userData>/thumbnails/<md5 先頭 2 文字>/<md5>.jpg。
//! 既存の Electron 版と同じく fast 経路は Windows の Shell サムネイル API + アンシャープ。
//! 失敗したとき (非 Windows を含む) は image crate のデコードに落とす。

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use md5::{Digest, Md5};

use crate::state::AppState;

pub const THUMB_SIZE: u32 = 256;
const JPEG_QUALITY: u8 = 80;
/** キャッシュの上限 (Electron 版と同じ 512 MB) */
pub const MAX_CACHE_BYTES: u64 = 512 * 1024 * 1024;
const PRUNE_INTERVAL_SECS: u64 = 300;
static LAST_PRUNE_SECS: AtomicU64 = AtomicU64::new(0);

fn cache_root(state: &AppState) -> PathBuf {
    state.user_data.join("thumbnails")
}

fn cache_key(filepath: &str, len: u64, mtime_nanos: u128, quality: &str) -> String {
    let mut hasher = Md5::new();
    hasher.update(format!("{filepath}|{len}|{mtime_nanos}|{quality}|v3").as_bytes());
    let digest = hasher.finalize();
    digest.iter().map(|b| format!("{b:02x}")).collect()
}

fn touch(path: &Path) {
    if let Ok(file) = fs::File::open(path) {
        let _ = file.set_modified(SystemTime::now());
    }
}

/** キャッシュが上限を超えていたら、更新日時の古いファイルから消す。消した数を返す */
pub fn prune_cache(root: &Path, max_bytes: u64) -> usize {
    let Ok(dirs) = fs::read_dir(root) else { return 0 };
    let mut entries: Vec<(PathBuf, u64, SystemTime)> = Vec::new();
    let mut total = 0u64;
    for dir in dirs.flatten() {
        if !dir.path().is_dir() {
            continue;
        }
        let Ok(files) = fs::read_dir(dir.path()) else { continue };
        for file in files.flatten() {
            let path = file.path();
            if path.extension().and_then(|e| e.to_str()) != Some("jpg") {
                continue;
            }
            let Ok(meta) = file.metadata() else { continue };
            let mtime = meta.modified().unwrap_or(UNIX_EPOCH);
            total += meta.len();
            entries.push((path, meta.len(), mtime));
        }
    }
    if total <= max_bytes {
        return 0;
    }
    entries.sort_by_key(|(_, _, mtime)| *mtime);
    let mut removed = 0;
    for (path, size, _) in entries {
        if total <= max_bytes {
            break;
        }
        if fs::remove_file(&path).is_ok() {
            total = total.saturating_sub(size);
            removed += 1;
        }
    }
    removed
}

/** 5 分に 1 回までキャッシュを片付ける */
pub fn maybe_prune(state: &AppState) {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let last = LAST_PRUNE_SECS.load(Ordering::SeqCst);
    if last != 0 && now.saturating_sub(last) < PRUNE_INTERVAL_SECS {
        return;
    }
    if LAST_PRUNE_SECS
        .compare_exchange(last, now.max(1), Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return;
    }
    let removed = prune_cache(&cache_root(state), MAX_CACHE_BYTES);
    if removed > 0 {
        crate::dlog!("[Thumb] pruned {removed} cached thumbnails");
    }
}

#[cfg(windows)]
fn generate_fast(filepath: &str) -> Result<image::RgbImage, String> {
    // Shell は SIIGBF_RESIZETOFIT で縦横比を保った画像を返すが、小さい画像は拡大しない。
    // 長辺を必ず 256px に揃え、縦横比を保ったまま正方形の枠に収める。
    let raw = crate::wic::shell_thumbnail(filepath, THUMB_SIZE)?;
    let fitted = fit_inside(&raw, THUMB_SIZE);
    Ok(crate::wic::sharpen(&fitted, crate::wic::SHARPEN_SIGMA, crate::wic::SHARPEN_AMOUNT))
}

/** 縦横比を保って size x size の正方形の枠に収まる大きさにする (長い辺を size に揃える)。
 *  切り抜きはしない。 */
fn fit_inside(image: &image::RgbImage, size: u32) -> image::RgbImage {
    let (w, h) = (image.width(), image.height());
    if w == 0 || h == 0 {
        return image::RgbImage::new(size, size);
    }
    let scale = (size as f32 / w as f32).min(size as f32 / h as f32);
    let rw = ((w as f32 * scale).round() as u32).clamp(1, size);
    let rh = ((h as f32 * scale).round() as u32).clamp(1, size);
    image::imageops::resize(image, rw, rh, image::imageops::FilterType::Lanczos3)
}

fn generate_slow(filepath: &str) -> Result<image::RgbImage, String> {
    let reader = image::ImageReader::open(filepath)
        .map_err(|e| format!("open: {e}"))?
        .with_guessed_format()
        .map_err(|e| format!("guess: {e}"))?;
    let image = reader.decode().map_err(|e| format!("decode: {e}"))?;
    let rgb = image.to_rgb8();
    Ok(fit_inside(&rgb, THUMB_SIZE))
}

fn generate_thumbnail(filepath: &str, quality: &str) -> Result<Vec<u8>, String> {
    let thumb = if quality == "high" {
        // 高画質は画像をデコードし、fast と同じく長辺 256 の枠に収める (切り抜かない)
        generate_slow(filepath)?
    } else {
        #[cfg(windows)]
        {
            match generate_fast(filepath) {
                Ok(thumb) => thumb,
                Err(err) => {
                    crate::dlog!("[Thumb] shell thumbnail failed ({err}); falling back to decode: {filepath}");
                    generate_slow(filepath)?
                }
            }
        }
        #[cfg(not(windows))]
        {
            generate_slow(filepath)?
        }
    };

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
    let quality = crate::db::get_settings(state)
        .map(|s| s.thumbnail_quality)
        .unwrap_or_else(|_| "fast".to_string());
    let key = cache_key(filepath, meta.len(), mtime, &quality);
    let dir = cache_root(state).join(&key[..2]);
    let cache_file = dir.join(format!("{key}.jpg"));

    if let Ok(bytes) = fs::read(&cache_file) {
        touch(&cache_file);
        return Ok(bytes);
    }

    // 同じ画像を同時に要求されても 1 回だけ作る
    let lock = state.thumb_lock(&key);
    let _guard = lock.lock().unwrap();
    if let Ok(bytes) = fs::read(&cache_file) {
        touch(&cache_file);
        return Ok(bytes);
    }

    let started = std::time::Instant::now();
    let bytes = generate_thumbnail(filepath, &quality)?;
    let _ = fs::create_dir_all(&dir);
    let tmp = dir.join(format!("{key}.jpg.tmp"));
    fs::write(&tmp, &bytes).map_err(|e| format!("write tmp: {e}"))?;
    fs::rename(&tmp, &cache_file).map_err(|e| format!("rename: {e}"))?;
    crate::dlog!("[Thumb] {} ({} ms, {} bytes, {quality})", filepath, started.elapsed().as_millis(), bytes.len());
    maybe_prune(state);
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::Rgb;

    #[test]
    fn fit_inside_fits_wide_image_in_square_without_cropping() {
        // 左半分が赤、右半分が青の横長画像。長い辺を 256 にし、全体を枠に収める
        let mut src = image::RgbImage::from_pixel(400, 200, Rgb([255, 0, 0]));
        for y in 0..200 {
            for x in 200..400 {
                src.put_pixel(x, y, Rgb([0, 0, 255]));
            }
        }
        let out = fit_inside(&src, 256);
        assert_eq!(out.dimensions(), (256, 128));
        // 左半分は赤、右半分は青のまま (切り抜かれない)
        let left = out.get_pixel(10, 64);
        let right = out.get_pixel(245, 64);
        assert!(left[0] > 230 && left[2] < 30, "left = {left:?}");
        assert!(right[2] > 230 && right[0] < 30, "right = {right:?}");
        let mid_left = out.get_pixel(100, 64);
        let mid_right = out.get_pixel(156, 64);
        assert!(mid_left[0] > mid_left[2], "mid_left = {mid_left:?}");
        assert!(mid_right[2] > mid_right[0], "mid_right = {mid_right:?}");
    }

    #[test]
    fn cache_key_depends_on_quality() {
        let fast = cache_key("C:/a.png", 10, 20, "fast");
        let high = cache_key("C:/a.png", 10, 20, "high");
        assert_ne!(fast, high);
        assert_eq!(fast, cache_key("C:/a.png", 10, 20, "fast"));
    }

    #[test]
    fn prune_cache_removes_oldest_when_over_limit() {
        let root = std::env::temp_dir().join(format!("taggedviewer-prune-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        let dir = root.join("ab");
        fs::create_dir_all(&dir).unwrap();
        let make = |name: &str, size: usize, age_secs: u64| {
            let path = dir.join(name);
            fs::write(&path, vec![0u8; size]).unwrap();
            let time = SystemTime::now() - std::time::Duration::from_secs(age_secs);
            fs::File::options().write(true).open(&path).unwrap().set_modified(time).unwrap();
            path
        };
        let old = make("old.jpg", 100, 300);
        let mid = make("mid.jpg", 100, 200);
        let new = make("new.jpg", 100, 100);
        fs::write(dir.join("keep.txt"), b"not a thumb").unwrap();

        // 250 バイトの上限に収まるよう、古い順に 1 個 (100) だけ消す
        assert_eq!(prune_cache(&root, 250), 1);
        assert!(!old.exists());
        assert!(mid.exists() && new.exists());
        assert!(dir.join("keep.txt").exists());
        // 上限内なら何もしない
        assert_eq!(prune_cache(&root, 500), 0);
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn fit_inside_fits_tall_image_in_square() {
        let mut src = image::RgbImage::from_pixel(200, 400, Rgb([0, 255, 0]));
        for y in 200..400 {
            for x in 0..200 {
                src.put_pixel(x, y, Rgb([0, 0, 255]));
            }
        }
        let out = fit_inside(&src, 256);
        assert_eq!(out.dimensions(), (128, 256));
        assert_eq!(*out.get_pixel(64, 10), Rgb([0, 255, 0]));
        assert_eq!(*out.get_pixel(64, 245), Rgb([0, 0, 255]));
        // 正方形はそのまま、小さい画像も長辺を 256 に揃える
        let square = image::RgbImage::from_pixel(64, 64, Rgb([1, 2, 3]));
        assert_eq!(fit_inside(&square, 256).dimensions(), (256, 256));
        let small = image::RgbImage::from_pixel(64, 32, Rgb([1, 2, 3]));
        assert_eq!(fit_inside(&small, 256).dimensions(), (256, 128));
    }
}
