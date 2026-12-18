//! `media` カスタムプロトコル。URL は `http://media.localhost/C:/images/a.png?size=thumb`。
//! DB に登録済みのパスだけを返す。

use std::borrow::Cow;

use percent_encoding::percent_decode_str;
use tauri::http::{Request, Response, StatusCode};
use tauri::{Manager, Runtime, UriSchemeContext};

use crate::state::AppState;
use crate::{db, thumb};

fn plain(status: StatusCode, body: &'static str) -> Response<Cow<'static, [u8]>> {
    Response::builder()
        .status(status)
        .header("Content-Type", "text/plain; charset=utf-8")
        .body(Cow::Borrowed(body.as_bytes()))
        .unwrap()
}

/** URL のパスをファイルパスに戻す。Windows は先頭の `/` を外し、`/` を `\` にして
 *  ドライブレターを大文字に戻す (URL のホスト経由で小文字になることがある) */
pub fn file_path_from_url_path(url_path: &str) -> String {
    let decoded = percent_decode_str(url_path).decode_utf8_lossy().to_string();
    #[cfg(windows)]
    {
        let trimmed = decoded.strip_prefix('/').unwrap_or(&decoded);
        let mut path = trimmed.replace('/', "\\");
        let bytes = path.as_bytes();
        if bytes.len() >= 2 && bytes[0].is_ascii_lowercase() && bytes[1] == b':' {
            path.replace_range(0..1, &(bytes[0] as char).to_ascii_uppercase().to_string());
        }
        path
    }
    #[cfg(not(windows))]
    {
        decoded
    }
}

/** URL のパスを解決し、DB に登録済みでなければ 403 にする */
fn resolve_media_path(url_path: &str, is_registered: impl Fn(&str) -> bool) -> Result<String, StatusCode> {
    let filepath = file_path_from_url_path(url_path);
    if is_registered(&filepath) {
        Ok(filepath)
    } else {
        Err(StatusCode::FORBIDDEN)
    }
}

fn serve_file(filepath: &str) -> Response<Cow<'static, [u8]>> {
    match std::fs::read(filepath) {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", content_type_for(filepath))
            .body(Cow::Owned(bytes))
            .unwrap(),
        Err(_) => plain(StatusCode::NOT_FOUND, "File not found"),
    }
}

fn content_type_for(filepath: &str) -> &'static str {
    let lower = filepath.to_lowercase();
    if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".bmp") {
        "image/bmp"
    } else {
        "application/octet-stream"
    }
}

pub fn handle_media<R: Runtime>(
    ctx: UriSchemeContext<'_, R>,
    request: Request<Vec<u8>>,
) -> Response<Cow<'static, [u8]>> {
    let state = ctx.app_handle().state::<AppState>();
    let state: &AppState = state.inner();
    let uri = request.uri();
    let wants_thumb = uri.query().map(|q| q.split('&').any(|p| p == "size=thumb")).unwrap_or(false);

    if !db::is_open(state) {
        return plain(StatusCode::FORBIDDEN, "Forbidden");
    }
    let filepath = match resolve_media_path(uri.path(), |path| db::is_registered(state, path)) {
        Ok(path) => path,
        Err(status) => return plain(status, "Forbidden"),
    };

    if wants_thumb {
        return match thumb::load_or_create(state, &filepath) {
            Ok(bytes) => Response::builder()
                .status(StatusCode::OK)
                .header("Content-Type", "image/jpeg")
                // 画質設定や画像の差し替えで同じ URL の内容が変わるのでブラウザにはキャッシュさせない
                .header("Cache-Control", "no-store")
                .body(Cow::Owned(bytes))
                .unwrap(),
            Err(err) => {
                crate::dlog!("[Media] thumbnail failed: {filepath}: {err}");
                plain(StatusCode::NOT_FOUND, "Thumbnail failed")
            }
        };
    }

    serve_file(&filepath)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn url_path_is_decoded_and_drive_letter_restored() {
        assert_eq!(file_path_from_url_path("/C:/images/a%20b.png"), r"C:\images\a b.png");
        #[cfg(windows)]
        {
            assert_eq!(file_path_from_url_path("/e:/x/images/a.png"), r"E:\x\images\a.png");
            assert_eq!(file_path_from_url_path("/E:/x/images/a.png"), r"E:\x\images\a.png");
        }
    }

    #[test]
    fn unregistered_path_returns_403() {
        assert_eq!(resolve_media_path("/C:/secret.png", |_| false), Err(StatusCode::FORBIDDEN));
        #[cfg(windows)]
        {
            assert_eq!(resolve_media_path("/e:/x/a.png", |p| p == r"E:\x\a.png"), Ok(r"E:\x\a.png".to_string()));
        }
    }

    #[test]
    fn missing_file_returns_404_and_existing_file_returns_200() {
        let missing = serve_file("Z:/taggedviewer-does-not-exist/a.png");
        assert_eq!(missing.status(), StatusCode::NOT_FOUND);

        let dir = std::env::temp_dir().join(format!("taggedviewer-media-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("a.png");
        std::fs::write(&path, b"png").unwrap();
        let response = serve_file(&path.to_string_lossy());
        assert_eq!(response.status(), StatusCode::OK);
        assert_eq!(response.headers().get("Content-Type").unwrap(), "image/png");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
