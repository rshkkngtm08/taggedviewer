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

/** URL のパスをファイルパスに戻す。Windows は先頭の `/` を外して `/` を `\` にする */
pub fn file_path_from_url_path(url_path: &str) -> String {
    let decoded = percent_decode_str(url_path).decode_utf8_lossy().to_string();
    #[cfg(windows)]
    {
        let trimmed = decoded.strip_prefix('/').unwrap_or(&decoded);
        trimmed.replace('/', "\\")
    }
    #[cfg(not(windows))]
    {
        decoded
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
    let filepath = file_path_from_url_path(uri.path());
    let wants_thumb = uri.query().map(|q| q.split('&').any(|p| p == "size=thumb")).unwrap_or(false);

    if !db::is_open(state) || !db::is_registered(state, &filepath) {
        return plain(StatusCode::FORBIDDEN, "Forbidden");
    }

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

    match std::fs::read(&filepath) {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", content_type_for(&filepath))
            .body(Cow::Owned(bytes))
            .unwrap(),
        Err(_) => plain(StatusCode::NOT_FOUND, "File not found"),
    }
}
