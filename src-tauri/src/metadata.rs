//! `image:getMetadata`。寸法・形式・ファイルサイズと PNG のテキストチャンクを返す。
//! Electron 版 `src/main/services/MetadataService.ts` と同じ項目。

use std::fs::File;
use std::io::Read;

use serde_json::{json, Map, Value};

use crate::prompt;

const HEAD_SCAN_BYTES: usize = 256 * 1024;
const MAX_TEXT_BYTES: usize = 1024 * 1024;

fn format_name(format: image::ImageFormat) -> &'static str {
    match format {
        image::ImageFormat::Png => "png",
        image::ImageFormat::Jpeg => "jpeg",
        image::ImageFormat::WebP => "webp",
        image::ImageFormat::Gif => "gif",
        image::ImageFormat::Bmp => "bmp",
        image::ImageFormat::Tiff => "tiff",
        _ => "unknown",
    }
}

fn read_head(filepath: &str, max_bytes: usize) -> Result<Vec<u8>, String> {
    let file = File::open(filepath).map_err(|e| e.to_string())?;
    let mut buf = Vec::new();
    file.take(max_bytes as u64).read_to_end(&mut buf).map_err(|e| e.to_string())?;
    Ok(buf)
}

/** 画像のメタデータを返す。読めないファイルは None */
pub fn get_image_metadata(filepath: &str) -> Option<Value> {
    let reader = image::ImageReader::open(filepath).ok()?;
    let reader = reader.with_guessed_format().ok()?;
    let format = reader.format()?;
    let (width, height) = reader.into_dimensions().ok()?;
    let size = std::fs::metadata(filepath).ok().map(|m| m.len());

    let mut text = Map::new();
    if format == image::ImageFormat::Png {
        if let Ok(head) = read_head(filepath, MAX_TEXT_BYTES) {
            for (key, value) in prompt::parse_png_text_chunks(&head) {
                text.insert(key, Value::String(value));
            }
        }
    }
    if text.is_empty() {
        // Electron 版と同じく、先頭に parameters があれば目印を入れる
        if let Ok(head) = read_head(filepath, HEAD_SCAN_BYTES) {
            if String::from_utf8_lossy(&head).contains("parameters") {
                text.insert(
                    "parameters".to_string(),
                    Value::String("Detected potential prompt data in file (parameters)".to_string()),
                );
            }
        }
    }

    let mut result = Map::new();
    result.insert("text".to_string(), Value::Object(text));
    result.insert("width".to_string(), json!(width));
    result.insert("height".to_string(), json!(height));
    result.insert("format".to_string(), json!(format_name(format)));
    if let Some(size) = size {
        result.insert("size".to_string(), json!(size));
    }
    Some(Value::Object(result))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn png_with_text(width: u32, height: u32, key: &str, value: &str) -> Vec<u8> {
        // 実際にデコードできる PNG を作り、IHDR の直後に tEXt チャンクを差し込む
        let image = image::RgbImage::from_pixel(width, height, image::Rgb([10, 20, 30]));
        let mut png = Vec::new();
        image
            .write_to(&mut std::io::Cursor::new(&mut png), image::ImageFormat::Png)
            .unwrap();
        let mut text = key.as_bytes().to_vec();
        text.push(0);
        text.extend_from_slice(value.as_bytes());
        let mut chunk = Vec::new();
        chunk.extend_from_slice(&(text.len() as u32).to_be_bytes());
        chunk.extend_from_slice(b"tEXt");
        chunk.extend_from_slice(&text);
        chunk.extend_from_slice(&[0, 0, 0, 0]);
        // 8 (署名) + 8 (len+type) + 13 (IHDR) + 4 (CRC) = 33
        png.splice(33..33, chunk);
        png
    }

    #[test]
    fn returns_dimensions_format_size_and_png_text() {
        let dir = std::env::temp_dir().join(format!("taggedviewer-meta-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("a.png");
        let bytes = png_with_text(64, 32, "parameters", "1girl, smile");
        std::fs::write(&file, &bytes).unwrap();

        let meta = get_image_metadata(&file.to_string_lossy()).expect("metadata");
        assert_eq!(meta["width"], 64);
        assert_eq!(meta["height"], 32);
        assert_eq!(meta["format"], "png");
        assert_eq!(meta["size"], bytes.len() as u64);
        assert_eq!(meta["text"]["parameters"], "1girl, smile");
        assert!(get_image_metadata(&dir.join("missing.png").to_string_lossy()).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
