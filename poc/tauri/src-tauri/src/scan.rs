//! ディレクトリ走査・同期・タグ付けキューのバックグラウンド実行。

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, AtomicI64, Ordering};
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

/** 処理中の画像を除いて未処理の先頭を 1 件取り、処理中として記録する */
fn claim_next(st: &AppState) -> Option<(i64, String)> {
    let mut claims = st.claims.lock().unwrap();
    let next = db::next_unprocessed_excluding(st, &claims);
    if let Some((id, _)) = &next {
        claims.insert(*id);
    }
    next
}

fn queue_worker(st: &AppState, app: &AppHandle, generation: u64, total: i64, done: &AtomicI64, failed: &AtomicBool) {
    loop {
        if st.generation.load(Ordering::SeqCst) != generation {
            break;
        }
        let Some((image_id, filepath)) = claim_next(st) else { break };
        match infer::tag_image(st, &filepath) {
            Ok(output) => {
                if let Err(err) = db::process_image_results(st, image_id, &output.tags) {
                    crate::dlog!("[Queue] failed to save tags for {filepath}: {err}");
                    failed.store(true, Ordering::SeqCst);
                    continue;
                }
                let current = done.fetch_add(1, Ordering::SeqCst) + 1;
                crate::dlog!(
                    "[Queue] {current}/{total} {} -> {} tags (decode {} ms, infer {} ms)",
                    filepath,
                    output.tags.len(),
                    output.decode_ms,
                    output.infer_ms
                );
                let _ = app.emit(
                    "scan:progress",
                    serde_json::json!({ "current": current, "total": total, "phase": "tagging" }),
                );
            }
            Err(err) => {
                // 失敗した画像は未処理のまま残す (今回の実行では再試行しない。次の開始で拾う)
                crate::dlog!("[Queue] inference failed for {filepath}: {err}");
                failed.store(true, Ordering::SeqCst);
            }
        }
    }
}

/** 未処理の画像を `threadCount` 本のスレッドで推論する。同時に 1 本だけ動かす */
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
        st.claims.lock().unwrap().clear();
        let total = db::unprocessed_count(st);
        if total == 0 {
            st.queue_running.store(false, Ordering::SeqCst);
            let _ = app.emit("scan:complete", ());
            return;
        }
        let threads = db::get_settings(st)
            .map(|s| s.thread_count)
            .unwrap_or(2)
            .clamp(1, 8) as usize;
        infer::log_mem("queue-start");
        let _ = app.emit("scan:start", ());
        let _ = app.emit(
            "scan:progress",
            serde_json::json!({ "current": 0, "total": total, "phase": "tagging" }),
        );
        let done = AtomicI64::new(0);
        let failed = AtomicBool::new(false);
        std::thread::scope(|scope| {
            for _ in 0..threads {
                let app = app.clone();
                let done = &done;
                let failed = &failed;
                scope.spawn(move || queue_worker(st, &app, generation, total, done, failed));
            }
        });
        let processed = done.load(Ordering::SeqCst);
        if failed.load(Ordering::SeqCst) {
            // 失敗が残ったときは次の scan:resume で再試行できるよう進捗を未完了のままにする
            crate::dlog!("[Queue] stopped with failures ({processed}/{total} processed)");
        }
        st.claims.lock().unwrap().clear();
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
