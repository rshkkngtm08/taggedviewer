//! ファイル監視による自動同期。既存 `WatcherService.ts` と同じく、
//! 追加・変更 (mtime 更新) を登録してタグ付けキューへ流し、削除を DB から外す。

use std::collections::HashSet;
use std::path::{Component, Path};
use std::time::{Duration, UNIX_EPOCH};

use notify_debouncer_full::notify::event::{ModifyKind, RenameMode};
use notify_debouncer_full::notify::{EventKind, RecommendedWatcher, RecursiveMode};
use notify_debouncer_full::{new_debouncer, DebouncedEvent, DebounceEventResult, Debouncer, RecommendedCache};
use tauri::{AppHandle, Emitter, Manager};

use crate::state::AppState;
use crate::{db, scan};

pub type Watcher = Debouncer<RecommendedWatcher, RecommendedCache>;

/** イベントが落ち着くまでの待ち時間 (chokidar の stabilityThreshold 1 秒 + flush 2 秒に相当) */
const DEBOUNCE_TIMEOUT: Duration = Duration::from_secs(2);

fn mtime_rfc3339(path: &Path) -> Option<String> {
    let modified = std::fs::metadata(path).ok()?.modified().ok()?;
    let duration = modified.duration_since(UNIX_EPOCH).ok()?;
    Some(
        chrono::DateTime::<chrono::Utc>::from(UNIX_EPOCH + duration)
            .to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
    )
}

/** 画像ファイルで、パスに隠し要素 (`.` で始まる名前) を含まないなら DB の形に正規化して返す */
fn image_path(root: &Path, path: &Path) -> Option<String> {
    let rel = path.strip_prefix(root).ok()?;
    for component in rel.components() {
        if let Component::Normal(name) = component {
            if name.to_string_lossy().starts_with('.') {
                return None;
            }
        }
    }
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    if !scan::IMAGE_EXTENSIONS.contains(&ext.as_str()) {
        return None;
    }
    Some(scan::normalize_path(path))
}

fn queue_add(root: &Path, path: &Path, adds: &mut HashSet<String>, removes: &mut HashSet<String>) {
    if let Some(p) = image_path(root, path) {
        removes.remove(&p);
        adds.insert(p);
    }
}

fn queue_remove(
    root: &Path,
    path: &Path,
    adds: &mut HashSet<String>,
    removes: &mut HashSet<String>,
    removed_dirs: &mut HashSet<String>,
) {
    if let Some(p) = image_path(root, path) {
        adds.remove(&p);
        removes.insert(p);
        return;
    }
    // ディレクトリごと消えたときは、配下の登録済み画像を後で DB から拾って消す
    let rel = path.strip_prefix(root).ok();
    let hidden = rel.map(|r| {
        r.components().any(|c| match c {
            Component::Normal(name) => name.to_string_lossy().starts_with('.'),
            _ => false,
        })
    });
    if hidden == Some(false) && path.extension().is_none() {
        removed_dirs.insert(scan::normalize_path(path));
    }
}

fn apply_events(app: AppHandle, root: &Path, events: Vec<DebouncedEvent>) {
    let state_guard = app.state::<AppState>();
    let state: &AppState = state_guard.inner();
    if db::current_library(state).as_deref() != root.to_str() {
        return;
    }

    let mut adds: HashSet<String> = HashSet::new();
    let mut removes: HashSet<String> = HashSet::new();
    let mut removed_dirs: HashSet<String> = HashSet::new();
    for debounced in events {
        let paths = &debounced.event.paths;
        match &debounced.event.kind {
            EventKind::Create(_) => {
                for path in paths {
                    queue_add(root, path, &mut adds, &mut removes);
                }
            }
            EventKind::Remove(_) => {
                for path in paths {
                    queue_remove(root, path, &mut adds, &mut removes, &mut removed_dirs);
                }
            }
            EventKind::Modify(ModifyKind::Name(mode)) => match mode {
                RenameMode::From => {
                    for path in paths {
                        queue_remove(root, path, &mut adds, &mut removes, &mut removed_dirs);
                    }
                }
                RenameMode::To => {
                    for path in paths {
                        queue_add(root, path, &mut adds, &mut removes);
                    }
                }
                RenameMode::Both => {
                    if let Some(old) = paths.first() {
                        queue_remove(root, old, &mut adds, &mut removes, &mut removed_dirs);
                    }
                    if let Some(new) = paths.last() {
                        queue_add(root, new, &mut adds, &mut removes);
                    }
                }
                _ => {
                    for path in paths {
                        if path.exists() {
                            queue_add(root, path, &mut adds, &mut removes);
                        } else {
                            queue_remove(root, path, &mut adds, &mut removes, &mut removed_dirs);
                        }
                    }
                }
            },
            EventKind::Modify(_) => {
                for path in paths {
                    queue_add(root, path, &mut adds, &mut removes);
                }
            }
            _ => {}
        }
    }

    if !removed_dirs.is_empty() {
        let dirs: Vec<String> = removed_dirs.into_iter().collect();
        for path in db::get_image_paths_under_dirs(state, &dirs) {
            adds.remove(&path);
            removes.insert(path);
        }
    }

    if adds.is_empty() && removes.is_empty() {
        return;
    }

    let mut needs_tagging = false;
    let mut changed_paths: Vec<String> = Vec::new();

    if !removes.is_empty() {
        let list: Vec<String> = removes.into_iter().collect();
        crate::dlog!("[Watcher] Processing {} removed files", list.len());
        match db::delete_images_by_paths(state, &list) {
            Ok(0) => {}
            Ok(_) => {}
            Err(err) => crate::dlog!("[Watcher] Error applying removals: {err}"),
        }
    }

    if !adds.is_empty() {
        let mut files: Vec<(String, String)> = Vec::new();
        for path in &adds {
            if let Some(mtime) = mtime_rfc3339(Path::new(path)) {
                files.push((path.clone(), mtime));
            }
        }
        crate::dlog!("[Watcher] Processing {} added files", adds.len());
        match db::apply_watched_adds(state, &files) {
            Ok((inserted, updated, changed)) => {
                needs_tagging = inserted > 0 || updated > 0;
                changed_paths = changed;
            }
            Err(err) => crate::dlog!("[Watcher] Error applying additions: {err}"),
        }
    }

    let _ = app.emit("scan:complete", ());
    if needs_tagging {
        scan::start_queue(app.clone());
    }
    if !changed_paths.is_empty() {
        scan::spawn_thumb_prefetch(app.clone(), changed_paths);
    }
}

/** 現在のライブラリの監視を始める (既に監視中なら止めてから始め直す) */
pub fn start(handle: AppHandle) {
    stop(&handle);
    let Some(lib_path) = ({
        let state = handle.state::<AppState>();
        db::current_library(&state)
    }) else {
        return;
    };
    crate::dlog!("[Watcher] Starting watch on {lib_path}");
    let root = std::path::PathBuf::from(&lib_path);
    let callback_root = root.clone();
    let callback_app = handle.clone();
    let debouncer = new_debouncer(DEBOUNCE_TIMEOUT, None, move |result: DebounceEventResult| {
        match result {
            Ok(events) => apply_events(callback_app.clone(), &callback_root, events),
            Err(errors) => crate::dlog!("[Watcher] Error: {errors:?}"),
        }
    });
    match debouncer {
        Ok(mut watcher) => {
            if let Err(err) = watcher.watch(&root, RecursiveMode::Recursive) {
                crate::dlog!("[Watcher] Failed to watch {}: {err}", root.display());
                return;
            }
            let state = handle.state::<AppState>();
            *state.watcher.lock().unwrap() = Some(watcher);
        }
        Err(err) => crate::dlog!("[Watcher] Failed to start: {err}"),
    }
}

pub fn stop(handle: &AppHandle) {
    let state = handle.state::<AppState>();
    let current = state.watcher.lock().unwrap().take();
    if let Some(watcher) = current {
        crate::dlog!("[Watcher] Stopping...");
        watcher.stop_nonblocking();
    }
}
