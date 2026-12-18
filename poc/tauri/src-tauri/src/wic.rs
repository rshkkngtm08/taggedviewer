//! Windows の Shell サムネイル API (`IShellItemImageFactory::GetImage`) で 256px の
//! サムネイルを得る。既存 Electron 版の `nativeImage.createThumbnailFromPath` と同じ系統で、
//! 全画素をデコードしないため速い。得られた画像は眠いので、既存と同じくアンシャープを掛ける。

use std::os::windows::ffi::OsStrExt;

use windows::core::PCWSTR;
use windows::Win32::Foundation::SIZE;
use windows::Win32::Graphics::Gdi::{
    DeleteObject, GetDC, GetDIBits, GetObjectW, ReleaseDC, BITMAP, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, DIB_RGB_COLORS, HBITMAP, HGDIOBJ,
};
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::UI::Shell::{
    IShellItemImageFactory, SHCreateItemFromParsingName, SIIGBF_RESIZETOFIT, SIIGBF_THUMBNAILONLY,
};

/** 既存の sharp のアンシャープと同じ強さ (sigma 0.8) */
pub const SHARPEN_SIGMA: f32 = 0.8;
pub const SHARPEN_AMOUNT: f32 = 1.0;

struct ComGuard(bool);

impl Drop for ComGuard {
    fn drop(&mut self) {
        if self.0 {
            unsafe { CoUninitialize() };
        }
    }
}

struct BitmapGuard(HBITMAP);

impl Drop for BitmapGuard {
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteObject(HGDIOBJ(self.0 .0));
        }
    }
}

/** HBITMAP (32bpp) を RGB に写す。透過は白の上に合成する (JPEG は透過を持てないため) */
#[allow(clippy::field_reassign_with_default)]
unsafe fn bitmap_to_rgb(hbitmap: HBITMAP, width: i32, height: i32) -> Result<Vec<u8>, String> {
    let hdc = GetDC(None);
    if hdc.is_invalid() {
        return Err("GetDC failed".to_string());
    }
    let mut info = BITMAPINFO::default();
    info.bmiHeader = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: width,
        biHeight: -height, // 上から下の順
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB.0,
        ..Default::default()
    };
    let mut bgra = vec![0u8; (width as usize) * (height as usize) * 4];
    let lines = GetDIBits(
        hdc,
        hbitmap,
        0,
        height as u32,
        Some(bgra.as_mut_ptr() as *mut core::ffi::c_void),
        &mut info,
        DIB_RGB_COLORS,
    );
    ReleaseDC(None, hdc);
    if lines == 0 {
        return Err("GetDIBits failed".to_string());
    }

    let mut rgb = Vec::with_capacity((width as usize) * (height as usize) * 3);
    for px in bgra.as_chunks::<4>().0 {
        let alpha = px[3] as u32;
        // Shell のビットマップは乗算済みアルファ。白 (255) の上に重ねる
        let over = |c: u8| -> u8 {
            if alpha == 255 {
                c
            } else {
                (c as u32 + (255 - alpha)).min(255) as u8
            }
        };
        rgb.push(over(px[2]));
        rgb.push(over(px[1]));
        rgb.push(over(px[0]));
    }
    Ok(rgb)
}

/** Shell からサムネイル (最大 size px) を得る。COM の初期化はこの中で行う */
pub fn shell_thumbnail(filepath: &str, size: u32) -> Result<image::RgbImage, String> {
    let hr = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED) };
    // S_OK / S_FALSE のときだけ後で初期化を解除する。RPC_E_CHANGED_MODE でも続行できる
    let _guard = ComGuard(hr.is_ok());

    let wide: Vec<u16> = std::ffi::OsStr::new(filepath)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let factory: IShellItemImageFactory = unsafe {
        SHCreateItemFromParsingName(PCWSTR(wide.as_ptr()), None)
            .map_err(|e| format!("SHCreateItemFromParsingName: {e}"))?
    };
    let hbitmap = unsafe {
        factory
            .GetImage(
                SIZE {
                    cx: size as i32,
                    cy: size as i32,
                },
                SIIGBF_THUMBNAILONLY | SIIGBF_RESIZETOFIT,
            )
            .map_err(|e| format!("GetImage: {e}"))?
    };
    let guard_bmp = BitmapGuard(hbitmap);

    let mut bmp = BITMAP::default();
    let copied = unsafe {
        GetObjectW(
            HGDIOBJ(guard_bmp.0 .0),
            std::mem::size_of::<BITMAP>() as i32,
            Some(&mut bmp as *mut BITMAP as *mut core::ffi::c_void),
        )
    };
    if copied == 0 || bmp.bmWidth <= 0 || bmp.bmHeight <= 0 {
        return Err("GetObject failed".to_string());
    }
    let rgb = unsafe { bitmap_to_rgb(guard_bmp.0, bmp.bmWidth, bmp.bmHeight)? };
    image::RgbImage::from_raw(bmp.bmWidth as u32, bmp.bmHeight as u32, rgb)
        .ok_or_else(|| "bitmap size mismatch".to_string())
}

/** ぼかしとの差を足して鮮鋭さを戻す (アンシャープマスク) */
pub fn sharpen(image: &image::RgbImage, sigma: f32, amount: f32) -> image::RgbImage {
    let blurred = image::imageops::blur(image, sigma);
    let mut out = image::RgbImage::new(image.width(), image.height());
    for ((dst, src), blur) in out
        .pixels_mut()
        .zip(image.pixels())
        .zip(blurred.pixels())
    {
        for c in 0..3 {
            let sharpened = src[c] as f32 + amount * (src[c] as f32 - blur[c] as f32);
            dst[c] = sharpened.round().clamp(0.0, 255.0) as u8;
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sharpen_keeps_flat_image_unchanged() {
        let flat = image::RgbImage::from_pixel(8, 8, image::Rgb([120, 130, 140]));
        let out = sharpen(&flat, SHARPEN_SIGMA, SHARPEN_AMOUNT);
        assert!(out.pixels().all(|p| *p == image::Rgb([120, 130, 140])));
    }

    /** Shell のサムネイルは縦横比を保ったまま 256px に収まる (正方形に潰さない) */
    #[test]
    fn shell_thumbnail_keeps_aspect_ratio() {
        let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../../../testimage/sfw.png");
        let Ok(path) = path.canonicalize() else { return };
        // canonicalize が付ける `\\?\` は SHCreateItemFromParsingName が受け付けない
        let path = path.to_string_lossy();
        let path = path.strip_prefix("\\\\?\\").unwrap_or(&path).to_string();
        // 元画像は 896x1152 (縦長 0.778)。正方形に潰すと 1.0 になる
        let thumb = shell_thumbnail(&path, 256).expect("shell thumbnail");
        assert_eq!(thumb.width().max(thumb.height()), 256);
        let ratio = thumb.width() as f32 / thumb.height() as f32;
        assert!((ratio - 896.0 / 1152.0).abs() < 0.02, "ratio = {ratio}");
    }
}
