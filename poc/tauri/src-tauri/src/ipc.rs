//! 既存レンダラーが呼ぶ `window.electron.ipcRenderer.invoke(channel, ...args)` を
//! 1 本のコマンド `ipc_invoke` で受けて、チャンネルごとに処理する。

use serde_json::{json, Value};
use tauri::{Emitter, Manager, State};
use tauri_plugin_updater::UpdaterExt;

use crate::state::AppState;
use crate::{db, files, metadata, prompt, scan, watch};

fn is_http_url(url: &str) -> bool {
    (url.starts_with("https://") || url.starts_with("http://"))
        && !url.chars().any(|c| c.is_control() || c.is_whitespace())
}

fn open_external(url: &str) -> bool {
    if !is_http_url(url) {
        return false;
    }
    #[cfg(windows)]
    {
        std::process::Command::new("rundll32")
            .arg("url.dll,FileProtocolHandler")
            .arg(url)
            .spawn()
            .is_ok()
    }
    #[cfg(not(windows))]
    {
        let _ = url;
        false
    }
}

const APP_VERSION: &str = env!("CARGO_PKG_VERSION");

/** Explorer の `/select,"path"` 引数を作る。引用符や制御文字を含むパスは開かない */
fn explorer_select_arg(filepath: &str) -> Option<String> {
    if filepath.is_empty() || filepath.contains('"') || filepath.chars().any(|c| c.is_control()) {
        return None;
    }
    Some(format!("/select,\"{filepath}\""))
}
const RELEASES_URL: &str = "https://github.com/rshkkngtm08/taggedviewer/releases";

/** Microsoft Store (MSIX) 版か。更新は Store が配信するので updater を使わない */
fn is_store_managed() -> bool {
    std::env::current_exe()
        .map(|p| p.to_string_lossy().to_lowercase().contains("\\windowsapps\\"))
        .unwrap_or(false)
}

fn offline() -> bool {
    std::env::var_os("TAGGEDVIEWER_OFFLINE").is_some()
}

async fn check_for_updates(st: &AppState) -> Value {
    if is_store_managed() {
        return json!({ "available": false, "storeManaged": true });
    }
    if offline() {
        return json!({ "available": false });
    }
    let updater = match st.app.updater() {
        Ok(updater) => updater,
        Err(err) => return json!({ "available": false, "error": err.to_string() }),
    };
    match updater.check().await {
        Ok(Some(update)) => json!({
            "available": true,
            "version": update.version,
            "releaseNotes": update.body,
            "releaseDate": update.date.map(|d| d.to_string()),
            "htmlUrl": RELEASES_URL,
        }),
        Ok(None) => json!({ "available": false }),
        Err(err) => json!({ "available": false, "error": err.to_string() }),
    }
}

async fn download_update(st: &AppState) -> Value {
    if is_store_managed() {
        return json!({ "success": false, "error": "Updates are delivered by the Store" });
    }
    if offline() {
        return json!({ "success": false, "error": "Offline" });
    }
    let updater = match st.app.updater() {
        Ok(updater) => updater,
        Err(err) => return json!({ "success": false, "error": err.to_string() }),
    };
    let update = match updater.check().await {
        Ok(Some(update)) => update,
        Ok(None) => return json!({ "success": false, "error": "No update available" }),
        Err(err) => return json!({ "success": false, "error": err.to_string() }),
    };
    let version = update.version.clone();
    let release_notes = update.body.clone();
    let app = st.app.clone();
    let mut downloaded: u64 = 0;
    let result = update
        .download_and_install(
            |chunk_length, content_length| {
                downloaded += chunk_length as u64;
                if let Some(total) = content_length.filter(|total| *total > 0) {
                    let percent = (downloaded as f64 / total as f64 * 100.0).min(100.0);
                    let _ = app.emit("app:download-progress", percent);
                }
            },
            || {},
        )
        .await;
    match result {
        Ok(()) => {
            let _ = st.app.emit(
                "app:update-downloaded",
                json!({ "version": version, "releaseNotes": release_notes }),
            );
            json!({ "success": true })
        }
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    }
}

fn arg(args: &[Value], index: usize) -> Option<&Value> {
    args.get(index).filter(|value| !value.is_null())
}

fn arg_str(args: &[Value], index: usize) -> Option<String> {
    arg(args, index).and_then(|value| value.as_str()).map(|s| s.to_string())
}

fn arg_i64(args: &[Value], index: usize) -> Option<i64> {
    arg(args, index).and_then(|value| value.as_i64().or_else(|| value.as_f64().map(|f| f as i64)))
}

fn arg_ids(args: &[Value], index: usize) -> Vec<i64> {
    arg(args, index)
        .and_then(|value| value.as_array())
        .map(|items| items.iter().filter_map(|v| v.as_i64()).collect())
        .unwrap_or_default()
}

fn arg_strings(args: &[Value], index: usize) -> Vec<String> {
    arg(args, index)
        .and_then(|value| value.as_array())
        .map(|items| items.iter().filter_map(|v| v.as_str().map(|s| s.to_string())).collect())
        .unwrap_or_default()
}

fn to_value<T: serde::Serialize>(value: T) -> Result<Value, String> {
    serde_json::to_value(value).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn ipc_invoke(channel: String, args: Vec<Value>, state: State<'_, AppState>) -> Result<Value, String> {
    let st: &AppState = state.inner();
    let args = args.as_slice();
    match channel.as_str() {
        // --- アプリ・設定 ---
        "app:getVersion" => Ok(Value::String(APP_VERSION.to_string())),
        "app:checkForUpdates" => Ok(check_for_updates(st).await),
        "app:downloadUpdate" => Ok(download_update(st).await),
        "app:installUpdate" => {
            if is_store_managed() {
                return Ok(Value::Bool(false));
            }
            // downloadUpdate で適用済みの更新を有効にするため再起動する
            st.app.restart();
            #[allow(unreachable_code)]
            Ok(Value::Bool(true))
        }
        "settings:get" => {
            if !db::is_open(st) {
                return Ok(json!({ "threadCount": 2, "language": "en", "thumbnailQuality": "fast" }));
            }
            to_value(db::get_settings(st)?)
        }
        "settings:set" => {
            if !db::is_open(st) {
                return Ok(json!({ "threadCount": 2, "language": "en", "thumbnailQuality": "fast" }));
            }
            let patch = arg(args, 0).cloned().unwrap_or_else(|| json!({}));
            let watch_enabled = patch.get("watchEnabled").and_then(|v| v.as_bool());
            let updated = db::update_settings(st, &patch)?;
            if let Some(enabled) = watch_enabled {
                if enabled {
                    watch::start(st.app.clone());
                } else {
                    watch::stop(&st.app);
                }
            }
            to_value(updated)
        }
        // --- ライブラリ ---
        "lib:open" => {
            let dir = match arg_str(args, 0) {
                Some(dir) => Some(dir),
                None => rfd::FileDialog::new()
                    .set_title("ライブラリのフォルダを選択")
                    .pick_folder()
                    .map(|p| p.to_string_lossy().to_string()),
            };
            let Some(dir) = dir else { return Ok(Value::Null) };
            watch::stop(&st.app);
            prompt::cancel(st);
            let opened = db::open_library(st, &dir)?;
            scan::spawn_sync(st.app.clone(), true);
            if db::get_settings(st).map(|s| s.watch_enabled).unwrap_or(false) {
                watch::start(st.app.clone());
            }
            prompt::schedule_prompt_index(st.app.clone());
            Ok(Value::String(opened))
        }
        "lib:current" => Ok(db::current_library(st).map(Value::String).unwrap_or(Value::Null)),
        "lib:sync" => {
            if !db::is_open(st) {
                return Ok(json!({ "added": 0, "removed": 0, "addedPaths": [], "updatedPaths": [] }));
            }
            let summary = scan::sync_now(st, None)?;
            if summary.added > 0 {
                scan::start_queue(st.app.clone());
                prompt::schedule_prompt_index(st.app.clone());
            }
            let changed: Vec<String> = summary
                .added_paths
                .iter()
                .chain(summary.updated_paths.iter())
                .cloned()
                .collect();
            if !changed.is_empty() {
                scan::spawn_thumb_prefetch(st.app.clone(), changed);
            }
            to_value(summary)
        }
        "lib:rescan" => {
            if !db::is_open(st) {
                return Ok(json!({ "success": false }));
            }
            let _ = scan::sync_now(st, None);
            db::reset_processed(st)?;
            scan::start_queue(st.app.clone());
            prompt::schedule_prompt_index(st.app.clone());
            Ok(json!({ "success": true }))
        }
        "scan:start" => {
            if db::is_open(st) {
                scan::spawn_sync(st.app.clone(), true);
                prompt::schedule_prompt_index(st.app.clone());
            }
            Ok(Value::Null)
        }
        "scan:resume" => {
            if db::is_open(st) && db::unprocessed_count(st) > 0 {
                scan::start_queue(st.app.clone());
            }
            Ok(Value::Null)
        }
        // --- 一覧・タグ ---
        "db:getImages" => {
            if !db::is_open(st) {
                return Ok(json!({ "images": [], "total": 0 }));
            }
            let limit = arg_i64(args, 0).unwrap_or(100);
            let offset = arg_i64(args, 1).unwrap_or(0);
            let sort_by = arg_str(args, 2).unwrap_or_else(|| "date".to_string());
            let order = arg_str(args, 3).unwrap_or_else(|| "desc".to_string());
            let seed = arg_i64(args, 4);
            to_value(db::get_images_page(st, limit, offset, &sort_by, &order, seed)?)
        }
        "db:getImageCount" => {
            if !db::is_open(st) {
                return Ok(json!(0));
            }
            Ok(json!(db::get_image_count(st)?))
        }
        "db:getTags" => {
            if !db::is_open(st) {
                return Ok(json!([]));
            }
            to_value(db::get_all_tags(st)?)
        }
        "db:getTagsForImage" => {
            if !db::is_open(st) {
                return Ok(json!([]));
            }
            let image_id = arg_i64(args, 0).ok_or_else(|| "imageId is required".to_string())?;
            to_value(db::get_tags_for_image(st, image_id)?)
        }
        "db:getImagesByTagFilter" => {
            if !db::is_open(st) {
                return Ok(json!({ "images": [], "total": 0 }));
            }
            let filter: db::TagFilter = arg(args, 0)
                .cloned()
                .and_then(|value| serde_json::from_value(value).ok())
                .unwrap_or_default();
            let limit = arg_i64(args, 1).unwrap_or(100);
            let offset = arg_i64(args, 2).unwrap_or(0);
            let sort_by = arg_str(args, 3).unwrap_or_else(|| "date".to_string());
            let order = arg_str(args, 4).unwrap_or_else(|| "desc".to_string());
            let seed = arg_i64(args, 5);
            to_value(db::get_images_by_tag_filter(st, &filter, limit, offset, &sort_by, &order, seed)?)
        }
        "db:toggleFavoriteTag" => {
            let id = arg_i64(args, 0).ok_or_else(|| "id is required".to_string())?;
            to_value(db::toggle_tag_flag(st, id, "is_favorite")?)
        }
        "db:toggleHiddenTag" => {
            let id = arg_i64(args, 0).ok_or_else(|| "id is required".to_string())?;
            to_value(db::toggle_tag_flag(st, id, "is_hidden")?)
        }
        "db:renameTag" => {
            let tag_id = arg_i64(args, 0).ok_or_else(|| "tagId is required".to_string())?;
            let name = arg_str(args, 1).unwrap_or_default();
            db::rename_tag(st, tag_id, &name)
        }
        "db:mergeTags" => {
            let source_id = arg_i64(args, 0).ok_or_else(|| "sourceId is required".to_string())?;
            let target_id = arg_i64(args, 1).ok_or_else(|| "targetId is required".to_string())?;
            db::merge_tags(st, source_id, target_id)
        }
        "db:addTagsToImages" => {
            let ids = arg_ids(args, 0);
            let names = arg_strings(args, 1);
            Ok(json!(db::add_tags_to_images(st, &ids, &names)?))
        }
        "db:removeTagsFromImages" => {
            let ids = arg_ids(args, 0);
            let names = arg_strings(args, 1);
            Ok(json!(db::remove_tags_from_images(st, &ids, &names)?))
        }
        "db:getTagGroups" => {
            if !db::is_open(st) {
                return Ok(json!([]));
            }
            to_value(db::get_all_tag_groups(st)?)
        }
        "db:createTagGroup" => {
            let pt = arg(args, 0).cloned().unwrap_or_else(|| json!({}));
            let name = pt.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let tag_ids: Vec<i64> = pt
                .get("tagIds")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|v| v.as_i64()).collect())
                .unwrap_or_default();
            to_value(db::create_tag_group(st, &name, &tag_ids)?)
        }
        "db:updateTagGroup" => {
            let pt = arg(args, 0).cloned().unwrap_or_else(|| json!({}));
            let id = pt.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
            let name = pt.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let tag_ids: Vec<i64> = pt
                .get("tagIds")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|v| v.as_i64()).collect())
                .unwrap_or_default();
            to_value(db::update_tag_group(st, id, &name, &tag_ids)?)
        }
        "db:deleteTagGroup" => {
            let pt = arg(args, 0).cloned().unwrap_or_else(|| json!({}));
            let id = pt.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
            to_value(db::delete_tag_group(st, id)?)
        }
        "db:getSmartFolders" => {
            if !db::is_open(st) {
                return Ok(json!([]));
            }
            to_value(db::get_smart_folders(st)?)
        }
        "db:saveSmartFolder" => {
            let pt = arg(args, 0).cloned().unwrap_or_else(|| json!({}));
            let name = pt.get("name").and_then(|v| v.as_str()).unwrap_or("").to_string();
            let filter: db::TagFilter = pt
                .get("filter")
                .cloned()
                .and_then(|value| serde_json::from_value(value).ok())
                .unwrap_or_default();
            to_value(db::save_smart_folder(st, &name, &filter)?)
        }
        "db:deleteSmartFolder" => {
            let id = arg_i64(args, 0).unwrap_or(0);
            to_value(db::delete_smart_folder(st, id)?)
        }
        "db:clear" => {
            if !db::is_open(st) {
                return Ok(Value::Bool(false));
            }
            db::clear_database(st)?;
            let _ = st.app.emit("scan:complete", ());
            Ok(Value::Bool(true))
        }
        "db:exportTags" => {
            if !db::is_open(st) {
                return Ok(json!({ "success": false, "reason": "no-library" }));
            }
            let lib = db::current_library(st).unwrap_or_default();
            let date = chrono::Local::now().format("%Y-%m-%d");
            let default_name = format!("taggedviewer-tags-{date}.json");
            let dialog = rfd::FileDialog::new()
                .set_title("タグをエクスポート")
                .set_directory(if lib.is_empty() { std::env::current_dir().unwrap_or_default() } else { std::path::PathBuf::from(&lib) })
                .set_file_name(&default_name)
                .add_filter("JSON", &["json"]);
            let Some(file_path) = dialog.save_file() else {
                return Ok(json!({ "success": false, "canceled": true }));
            };
            let (tags, images) = db::export_tag_backup(st)?;
            let links: usize = images.iter().map(|image| image.tags.len()).sum();
            let backup = db::TagBackup {
                version: 1,
                exported_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, true),
                library_path: lib,
                tags: tags.clone(),
                images: images.clone(),
            };
            let text = match serde_json::to_string_pretty(&backup) {
                Ok(text) => text,
                Err(_) => return Ok(json!({ "success": false, "reason": "error" })),
            };
            if std::fs::write(&file_path, text).is_err() {
                return Ok(json!({ "success": false, "reason": "error" }));
            }
            Ok(json!({
                "success": true,
                "filePath": file_path.to_string_lossy(),
                "tags": tags.len(),
                "images": images.len(),
                "links": links
            }))
        }
        "db:importTags" => {
            if !db::is_open(st) {
                return Ok(json!({ "success": false, "reason": "no-library" }));
            }
            let dialog = rfd::FileDialog::new()
                .set_title("タグをインポート")
                .add_filter("JSON", &["json"]);
            let Some(file_path) = dialog.pick_file() else {
                return Ok(json!({ "success": false, "canceled": true }));
            };
            let Ok(text) = std::fs::read_to_string(&file_path) else {
                return Ok(json!({ "success": false, "reason": "error" }));
            };
            let Ok(value) = serde_json::from_str::<Value>(&text) else {
                return Ok(json!({ "success": false, "reason": "invalid" }));
            };
            let Some(backup) = db::parse_tag_backup(&value) else {
                return Ok(json!({ "success": false, "reason": "invalid" }));
            };
            let (tags, links_added, images_matched, images_missing) = db::import_tag_backup(st, &backup)?;
            Ok(json!({
                "success": true,
                "tags": tags,
                "linksAdded": links_added,
                "imagesMatched": images_matched,
                "imagesMissing": images_missing
            }))
        }
        // --- 画像操作 ---
        "images:retag" => {
            if !db::is_open(st) {
                return Ok(json!(0));
            }
            let ids = arg_ids(args, 0);
            let count = db::reset_processed_images(st, &ids)?;
            scan::start_queue(st.app.clone());
            Ok(json!(count))
        }
        "images:fileOperation" => {
            let empty = files::FileOpOutcome::default();
            if !db::is_open(st) {
                return to_value(empty);
            }
            let pt = arg(args, 0).cloned().unwrap_or_else(|| json!({}));
            let ids: Vec<i64> = pt
                .get("imageIds")
                .and_then(|v| v.as_array())
                .map(|a| a.iter().filter_map(|v| v.as_i64()).collect())
                .unwrap_or_default();
            let Some(target_dir) = pt.get("targetDir").and_then(|v| v.as_str()).filter(|s| !s.is_empty()).map(|s| s.to_string()) else {
                return to_value(empty);
            };
            let mode = if pt.get("mode").and_then(|v| v.as_str()) == Some("move") { "move" } else { "copy" }.to_string();
            let paths = db::get_image_paths_by_ids(st, &ids);
            if paths.is_empty() {
                return to_value(empty);
            }
            st.file_op_canceled.store(false, std::sync::atomic::Ordering::SeqCst);
            let app = st.app.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                let state_guard = app.state::<AppState>();
                let state: &AppState = state_guard.inner();
                let _ = app.emit("files:progress", json!({ "current": 0, "total": paths.len(), "mode": mode }));
                let outcome = files::operate_on_files(
                    &paths,
                    &target_dir,
                    &mode,
                    &state.file_op_canceled,
                    &|current, total| {
                        let _ = app.emit("files:progress", json!({ "current": current, "total": total, "mode": mode }));
                    },
                );
                if mode == "move" && !outcome.moved_from.is_empty() {
                    let _ = db::delete_images_by_paths(state, &outcome.moved_from);
                }
                outcome
            })
            .await
            .map_err(|e| format!("file operation task failed: {e}"))?;
            to_value(result)
        }
        "images:cancelFileOperation" => {
            st.file_op_canceled.store(true, std::sync::atomic::Ordering::SeqCst);
            Ok(Value::Bool(true))
        }
        // --- ダイアログ・シェル ---
        "dialog:openDirectory" => {
            let picked = rfd::FileDialog::new()
                .pick_folder()
                .map(|p| Value::String(p.to_string_lossy().to_string()))
                .unwrap_or(Value::Null);
            Ok(picked)
        }
        "shell:showItemInFolder" => {
            if let Some(filepath) = arg_str(args, 0) {
                if db::is_registered(st, &filepath) {
                    if let Some(arg) = explorer_select_arg(&filepath) {
                        let _ = std::process::Command::new("explorer").arg(arg).spawn();
                    }
                }
            }
            Ok(Value::Bool(true))
        }
        "shell:openExternal" => {
            let opened = arg_str(args, 0).map(|url| open_external(&url)).unwrap_or(false);
            Ok(Value::Bool(opened))
        },
        // --- 先読み・メタデータ・プロンプト (PoC では最小) ---
        "thumbs:prefetch" => {
            let paths = arg_strings(args, 0);
            if db::is_open(st) && !paths.is_empty() {
                scan::spawn_thumb_prefetch(st.app.clone(), paths);
            }
            Ok(json!({ "generated": 0, "skipped": 0, "failed": 0, "stopped": false }))
        }
        "image:getMetadata" => {
            let Some(filepath) = arg_str(args, 0) else { return Ok(Value::Null) };
            if !db::is_registered(st, &filepath) {
                return Ok(Value::Null);
            }
            Ok(metadata::get_image_metadata(&filepath).unwrap_or(Value::Null))
        }
        "db:searchImagesByPrompt" => {
            if !db::is_open(st) {
                return Ok(json!({ "images": [], "total": 0 }));
            }
            let query = arg_str(args, 0).unwrap_or_default();
            let limit = arg_i64(args, 1).unwrap_or(100);
            let offset = arg_i64(args, 2).unwrap_or(0);
            let sort_by = arg_str(args, 3).unwrap_or_else(|| "date".to_string());
            let order = arg_str(args, 4).unwrap_or_else(|| "desc".to_string());
            let filter: db::TagFilter = arg(args, 5)
                .cloned()
                .and_then(|value| serde_json::from_value(value).ok())
                .unwrap_or_default();
            let seed = arg_i64(args, 6);
            to_value(db::search_images_by_prompt(
                st, &query, &filter, limit, offset, &sort_by, &order, seed,
            )?)
        }
        "prompt:index" => {
            if !db::is_open(st) {
                return Ok(json!({ "indexed": 0, "failed": 0, "stopped": true }));
            }
            // 索引は別スレッドで動かし、画面 (Tauri のコマンド処理) を止めずに完了結果だけ返す
            let epoch = st.prompt_epoch.load(std::sync::atomic::Ordering::SeqCst);
            let handle = st.app.clone();
            match tauri::async_runtime::spawn_blocking(move || prompt::run_prompt_index(handle, epoch)).await {
                Ok(result) => to_value(result),
                Err(err) => Err(format!("prompt index task failed: {err}")),
            }
        }
        "prompt:getForImage" => {
            if !db::is_open(st) {
                return Ok(Value::Null);
            }
            let Some(image_id) = arg_i64(args, 0) else { return Ok(Value::Null) };
            Ok(db::get_prompt_for_image(st, image_id)?.unwrap_or(Value::Null))
        }
        other => Err(format!("Unsupported IPC channel in PoC: {other}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_http_and_https_urls_are_opened_externally() {
        assert!(is_http_url("https://example.com/a?b=1"));
        assert!(is_http_url("http://example.com"));
        assert!(!is_http_url("javascript:alert(1)"));
        assert!(!is_http_url("file:///C:/a.txt"));
        assert!(!is_http_url("https://example.com/a b"));
        assert!(!is_http_url("https://example.com/\nnext"));
    }

    #[test]
    fn explorer_select_arg_quotes_paths_with_spaces_and_commas() {
        assert_eq!(
            explorer_select_arg(r"C:\images\a b,c.png"),
            Some(r#"/select,"C:\images\a b,c.png""#.to_string())
        );
        assert_eq!(explorer_select_arg(""), None);
        assert_eq!(explorer_select_arg("C:/a\"b.png"), None);
        assert_eq!(explorer_select_arg("C:/a\nb.png"), None);
    }
}
