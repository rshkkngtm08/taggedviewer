//! ディレクトリ走査・同期・タグ付けキューのバックグラウンド実行。

use std::sync::atomic::Ordering;
use std::time::UNIX_EPOCH;

use tauri::{AppHandle, Emitter, Manager};
use walkdir::WalkDir;

use crate::db;
use crate::infer;
use crate::state::AppState;
use crate::thumb;

pub const IMAGE_EXTENSIONS: [&str; 6] = ["jpg", "jpeg", "png", "webp", "gif", "bmp"];

pub fn scan_directory(root: &str) -> Vec<(String, String)> {
    let mut files = Vec::new();
    for entry in WalkDir::new(root).into_iter().filter_entry(|e| {
        let name = e.file_name().to_string_lossy();
        !(e.file_type().is_dir() && (name == ".taggedviewer" || name.starts_with('.')))
    }) {
        let Ok(entry) = entry else { continue };
        if !entry.file_type().is_file() {
            continue;
        }
        let path = entry.path();
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase())
            .unwrap_or_default();
        if !IMAGE_EXTENSIONS.contains(&ext.as_str()) {
            continue;
        }
        let mtime = entry
            .metadata()
            .ok()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| chrono::DateTime::<chrono::Utc>::from(UNIX_EPOCH + d).to_rfc3339_opts(chrono::SecondsFormat::Millis, true))
            .unwrap_or_default();
        files.push((normalize_path(path), mtime));
    }
    files
}

/** DB と URL で同じ形になるよう、Windows のパス区切りを `\` に揃える */
pub fn normalize_path(path: &std::path::Path) -> String {
    let raw = path.to_string_lossy().to_string();
    if cfg!(windows) {
        raw.replace('/', "\\")
    } else {
        raw
    }
}

/** ライブラリを走査して DB に反映する。omitted_dir を渡すとそのディレクトリだけ走査する */
pub fn sync_now(state: &AppState, only_dir: Option<&str>) -> Result<db::SyncSummary, String> {
    let root = match only_dir {
        Some(dir) => dir.to_string(),
        None => match db::current_library(state) {
            Some(lib) => lib,
            None => return Err("no library open".to_string()),
        },
    };
    let files = scan_directory(&root);
    let (added, removed, added_paths, updated_paths) = db::sync_registered_files(state, &files)?;
    Ok(db::SyncSummary { added, removed, added_paths, updated_paths })
}

/** 走査と同期を別スレッドで行い、終わったら scan:complete を送る */
pub fn spawn_sync(handle: AppHandle, start_queue_after: bool) {
    std::thread::spawn(move || {
        let state_guard = handle.state::<AppState>();
        let state: &AppState = state_guard.inner();
        let result = sync_now(state, None);
        match result {
            Ok(summary) => {
                crate::dlog!("[Sync] added={} removed={} updated={}", summary.added, summary.removed, summary.updated_paths.len());
                let _ = handle.emit("scan:complete", ());
                if start_queue_after && summary.added > 0 {
                    start_queue(handle.clone());
                }
            }
            Err(err) => {
                crate::dlog!("[Sync] failed: {err}");
                let _ = handle.emit("scan:complete", ());
            }
        }
    });
}

/** 未処理の画像を 1 枚ずつ推論する。同時に 1 本だけ動かす */
pub fn start_queue(handle: AppHandle) {
    let state = handle.state::<AppState>();
    let state: &AppState = state.inner();
    if state.queue_running.swap(true, Ordering::SeqCst) {
        return;
    }
    let generation = state.generation.load(Ordering::SeqCst);
    let app = handle.clone();
    std::thread::spawn(move || {
        let state_guard = app.state::<AppState>();
        let st: &AppState = state_guard.inner();
        let total = db::unprocessed_count(st);
        if total == 0 {
            st.queue_running.store(false, Ordering::SeqCst);
            let _ = app.emit("scan:complete", ());
            return;
        }
        infer::log_mem("queue-start");
        let _ = app.emit("scan:start", ());
        let _ = app.emit(
            "scan:progress",
            serde_json::json!({ "current": 0, "total": total, "phase": "tagging" }),
        );
        let mut done = 0i64;
        loop {
            if st.generation.load(Ordering::SeqCst) != generation {
                break;
            }
            let Some((image_id, filepath)) = db::next_unprocessed(st) else { break };
            let result = infer::tag_image(st, &filepath);
            match result {
                Ok(output) => {
                    if let Err(err) = db::process_image_results(st, image_id, &output.tags) {
                        crate::dlog!("[Queue] failed to save tags for {filepath}: {err}");
                        break;
                    }
                    done += 1;
                    crate::dlog!(
                        "[Queue] {done}/{total} {} -> {} tags (decode {} ms, infer {} ms)",
                        filepath,
                        output.tags.len(),
                        output.decode_ms,
                        output.infer_ms
                    );
                    let _ = app.emit(
                        "scan:progress",
                        serde_json::json!({ "current": done, "total": total, "phase": "tagging" }),
                    );
                }
                Err(err) => {
                    crate::dlog!("[Queue] inference failed for {filepath}: {err}");
                    break;
                }
            }
        }
        st.queue_running.store(false, Ordering::SeqCst);
        infer::log_mem("queue-end");
        let _ = app.emit("scan:complete", ());
    });
}

pub fn spawn_thumb_prefetch(handle: AppHandle, paths: Vec<String>) {
    std::thread::spawn(move || {
        let state_guard = handle.state::<AppState>();
        let state: &AppState = state_guard.inner();
        for path in paths {
            if db::is_registered(state, &path) {
                let _ = thumb::load_or_create(state, &path);
            }
        }
    });
}
