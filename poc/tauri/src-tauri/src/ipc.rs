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
    let Some(app) = st.app.as_ref() else {
        return json!({ "available": false, "error": "app handle unavailable" });
    };
    let updater = match app.updater() {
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
    let Some(app) = st.app.as_ref() else {
        return json!({ "success": false, "error": "app handle unavailable" });
    };
    let updater = match app.updater() {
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
    let app = app.clone();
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
            let _ = app.emit(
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
    dispatch(state.inner(), &channel, &args).await
}

/** チャンネルごとの処理本体。画面やイベントが要る箇所だけ `st.app` を使うので、
 *  単体テストでは `app = None` の AppState で DB 系のハンドラをそのまま呼べる */
async fn dispatch(st: &AppState, channel: &str, args: &[Value]) -> Result<Value, String> {
    match channel {
        // --- アプリ・設定 ---
        "app:getVersion" => Ok(Value::String(APP_VERSION.to_string())),
        "app:checkForUpdates" => Ok(check_for_updates(st).await),
        "app:downloadUpdate" => Ok(download_update(st).await),
        "app:installUpdate" => {
            if is_store_managed() {
                return Ok(Value::Bool(false));
            }
            // downloadUpdate で適用済みの更新を有効にするため再起動する
            if let Some(app) = st.app.as_ref() {
                app.restart();
            }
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
            if let (Some(enabled), Some(app)) = (watch_enabled, st.app.as_ref()) {
                if enabled {
                    watch::start(app.clone());
                } else {
                    watch::stop(app);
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
            if let Some(app) = st.app.as_ref() {
                watch::stop(app);
            }
            prompt::cancel(st);
            let opened = db::open_library(st, &dir)?;
            if let Some(app) = st.app.as_ref() {
                scan::spawn_sync(app.clone(), true);
                if db::get_settings(st).map(|s| s.watch_enabled).unwrap_or(false) {
                    watch::start(app.clone());
                }
                prompt::schedule_prompt_index(app.clone());
            }
            Ok(Value::String(opened))
        }
        "lib:current" => Ok(db::current_library(st).map(Value::String).unwrap_or(Value::Null)),
        "lib:sync" => {
            if !db::is_open(st) {
                return Ok(json!({ "added": 0, "removed": 0, "addedPaths": [], "updatedPaths": [] }));
            }
            let summary = scan::sync_now(st, None)?;
            if let Some(app) = st.app.as_ref() {
                if summary.added > 0 {
                    scan::start_queue(app.clone());
                    prompt::schedule_prompt_index(app.clone());
                }
                let changed: Vec<String> = summary
                    .added_paths
                    .iter()
                    .chain(summary.updated_paths.iter())
                    .cloned()
                    .collect();
                if !changed.is_empty() {
                    scan::spawn_thumb_prefetch(app.clone(), changed);
                }
            }
            to_value(summary)
        }
        "lib:rescan" => {
            if !db::is_open(st) {
                return Ok(json!({ "success": false }));
            }
            let _ = scan::sync_now(st, None);
            db::reset_processed(st)?;
            if let Some(app) = st.app.as_ref() {
                scan::start_queue(app.clone());
                prompt::schedule_prompt_index(app.clone());
            }
            Ok(json!({ "success": true }))
        }
        "scan:start" => {
            if db::is_open(st) {
                if let Some(app) = st.app.as_ref() {
                    scan::spawn_sync(app.clone(), true);
                    prompt::schedule_prompt_index(app.clone());
                }
            }
            Ok(Value::Null)
        }
        "scan:resume" => {
            if db::is_open(st) && db::unprocessed_count(st) > 0 {
                if let Some(app) = st.app.as_ref() {
                    scan::start_queue(app.clone());
                }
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
            if let Some(app) = st.app.as_ref() {
                let _ = app.emit("scan:complete", ());
            }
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
            if let Some(app) = st.app.as_ref() {
                scan::start_queue(app.clone());
            }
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
            let Some(app) = st.app.clone() else {
                return Err("app handle unavailable".to_string());
            };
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
                if let Some(app) = st.app.as_ref() {
                    scan::spawn_thumb_prefetch(app.clone(), paths);
                }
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
            let Some(handle) = st.app.clone() else {
                return Err("app handle unavailable".to_string());
            };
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

    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn test_root() -> PathBuf {
        let unique = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let root = std::env::temp_dir().join(format!("taggedviewer-ipc-test-{}-{unique}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn call(st: &AppState, channel: &str, args: &[Value]) -> Result<Value, String> {
        tauri::async_runtime::block_on(dispatch(st, channel, args))
    }

    fn open_lib(st: &AppState, dir: &std::path::Path) -> Value {
        call(st, "lib:open", &[json!(dir.to_string_lossy())]).unwrap()
    }

    fn exec(st: &AppState, sql: &str) {
        let guard = st.db.lock().unwrap();
        guard.as_ref().unwrap().conn.execute_batch(sql).unwrap();
    }

    fn query_i64(st: &AppState, sql: &str) -> i64 {
        let guard = st.db.lock().unwrap();
        guard.as_ref().unwrap().conn.query_row(sql, [], |row| row.get(0)).unwrap()
    }

    #[test]
    fn ipc_settings_get_set_and_no_library_defaults() {
        let root = test_root();
        let st = AppState::new_for_test(root.join("userdata"));
        // ライブラリ未オープン時は既定値だけ返す
        assert_eq!(
            call(&st, "settings:get", &[]).unwrap(),
            json!({ "threadCount": 2, "language": "en", "thumbnailQuality": "fast" })
        );
        open_lib(&st, &root.join("lib"));
        let defaults = call(&st, "settings:get", &[]).unwrap();
        assert_eq!(defaults["threadCount"], 2);
        assert_eq!(defaults["language"], "en");
        assert_eq!(defaults["thumbnailQuality"], "fast");
        assert_eq!(defaults["watchEnabled"], false);

        let updated = call(
            &st,
            "settings:set",
            &[json!({ "threadCount": 6, "language": "ja", "thumbnailQuality": "high", "watchEnabled": true })],
        )
        .unwrap();
        assert_eq!(updated["threadCount"], 6);
        assert_eq!(updated["language"], "ja");
        assert_eq!(updated["thumbnailQuality"], "high");
        assert_eq!(updated["watchEnabled"], true);
        let reread = call(&st, "settings:get", &[]).unwrap();
        assert_eq!(reread["threadCount"], 6);
        assert_eq!(reread["thumbnailQuality"], "high");
        assert_eq!(reread["watchEnabled"], true);
        drop(st);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn ipc_library_open_switch_and_current() {
        let root = test_root();
        let st = AppState::new_for_test(root.join("userdata"));
        assert_eq!(call(&st, "lib:current", &[]).unwrap(), Value::Null);
        assert_eq!(call(&st, "db:getImages", &[]).unwrap(), json!({ "images": [], "total": 0 }));

        let lib_a = root.join("lib-a");
        let lib_b = root.join("lib-b");
        assert_eq!(open_lib(&st, &lib_a), json!(lib_a.to_string_lossy()));
        assert_eq!(call(&st, "lib:current", &[]).unwrap(), json!(lib_a.to_string_lossy()));
        exec(
            &st,
            "INSERT INTO images (filepath, processed) VALUES ('C:/a.png', 1);\n             INSERT INTO tags (name) VALUES ('alpha');\n             INSERT INTO image_tags (image_id, tag_id, score) VALUES (1, 1, 1.0);",
        );
        assert_eq!(call(&st, "db:getImageCount", &[]).unwrap(), json!(1));

        // 別ライブラリへ切り替えると、そのライブラリの DB になる
        open_lib(&st, &lib_b);
        assert_eq!(call(&st, "lib:current", &[]).unwrap(), json!(lib_b.to_string_lossy()));
        assert_eq!(call(&st, "db:getImageCount", &[]).unwrap(), json!(0));
        assert_eq!(call(&st, "db:getTags", &[]).unwrap(), json!([]));

        // 元へ戻すと前の内容が残っている
        open_lib(&st, &lib_a);
        assert_eq!(call(&st, "db:getImageCount", &[]).unwrap(), json!(1));
        let tags = call(&st, "db:getTags", &[]).unwrap();
        assert_eq!(tags[0]["name"], "alpha");
        drop(st);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn ipc_tags_get_toggle_rename_merge_add_and_remove() {
        let root = test_root();
        let st = AppState::new_for_test(root.join("userdata"));
        open_lib(&st, &root.join("lib"));
        exec(
            &st,
            "INSERT INTO images (filepath, processed) VALUES ('C:/a.png', 1), ('C:/b.png', 1);\n             INSERT INTO tags (name) VALUES ('alpha'), ('beta');\n             INSERT INTO image_tags (image_id, tag_id, score) VALUES (1, 1, 1.0), (2, 1, 1.0);",
        );

        let page = call(&st, "db:getImages", &[json!(10), json!(0), json!("name"), json!("asc")]).unwrap();
        assert_eq!(page["total"], 2);
        assert_eq!(page["images"].as_array().unwrap().len(), 2);

        let for_image = call(&st, "db:getTagsForImage", &[json!(1)]).unwrap();
        assert_eq!(for_image.as_array().unwrap().len(), 1);
        assert_eq!(for_image[0]["name"], "alpha");
        assert_eq!(for_image[0]["count"], 2);

        let fav = call(&st, "db:toggleFavoriteTag", &[json!(1)]).unwrap();
        assert_eq!(fav["is_favorite"], true);
        let hidden = call(&st, "db:toggleHiddenTag", &[json!(1)]).unwrap();
        assert_eq!(hidden["is_hidden"], true);
        assert_eq!(call(&st, "db:toggleFavoriteTag", &[]).unwrap_err(), "id is required");
        assert_eq!(call(&st, "db:toggleHiddenTag", &[]).unwrap_err(), "id is required");

        // 改名
        assert_eq!(call(&st, "db:renameTag", &[json!(1), json!("alpha2")]).unwrap(), json!({ "success": true }));
        assert_eq!(
            call(&st, "db:renameTag", &[json!(1), json!("beta")]).unwrap(),
            json!({ "success": false, "reason": "duplicate" })
        );
        assert_eq!(
            call(&st, "db:renameTag", &[json!(1), json!("  ")]).unwrap(),
            json!({ "success": false, "reason": "invalid" })
        );
        assert_eq!(
            call(&st, "db:renameTag", &[json!(999), json!("x")]).unwrap(),
            json!({ "success": false, "reason": "missing" })
        );
        assert_eq!(call(&st, "db:renameTag", &[]).unwrap_err(), "tagId is required");

        // 統合 (同じ ID は何もしない)
        assert_eq!(
            call(&st, "db:mergeTags", &[json!(1), json!(1)]).unwrap(),
            json!({ "merged": false, "moved": 0 })
        );
        assert_eq!(
            call(&st, "db:mergeTags", &[json!(1), json!(2)]).unwrap(),
            json!({ "merged": true, "moved": 2 })
        );
        let after_merge = call(&st, "db:getTagsForImage", &[json!(1)]).unwrap();
        assert_eq!(after_merge.as_array().unwrap().len(), 1);
        assert_eq!(after_merge[0]["name"], "beta");
        assert_eq!(call(&st, "db:mergeTags", &[json!(1)]).unwrap_err(), "targetId is required");

        // 一括追加・削除
        assert_eq!(
            call(&st, "db:addTagsToImages", &[json!([1, 2]), json!(["gamma", "delta"])]).unwrap(),
            json!(4)
        );
        let added = call(&st, "db:getTagsForImage", &[json!(1)]).unwrap();
        assert_eq!(added.as_array().unwrap().len(), 3);
        assert_eq!(
            call(&st, "db:removeTagsFromImages", &[json!([1]), json!(["gamma"])]).unwrap(),
            json!(1)
        );
        let removed = call(&st, "db:getTagsForImage", &[json!(1)]).unwrap();
        assert_eq!(removed.as_array().unwrap().len(), 2);
        assert_eq!(
            call(&st, "db:getImagesByTagFilter", &[json!({ "all": ["delta"], "any": [], "none": [] })]).unwrap()["total"],
            2
        );
        assert_eq!(call(&st, "db:getTagsForImage", &[]).unwrap_err(), "imageId is required");
        drop(st);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn ipc_tag_groups_and_smart_folders() {
        let root = test_root();
        let st = AppState::new_for_test(root.join("userdata"));
        open_lib(&st, &root.join("lib"));
        exec(&st, "INSERT INTO tags (name) VALUES ('alpha'), ('beta');");

        assert_eq!(call(&st, "db:getTagGroups", &[]).unwrap(), json!([]));
        let created = call(&st, "db:createTagGroup", &[json!({ "name": "g1", "tagIds": [1] })]).unwrap();
        assert_eq!(created.as_array().unwrap().len(), 1);
        assert_eq!(created[0]["name"], "g1");
        assert_eq!(created[0]["tags"].as_array().unwrap().len(), 1);
        let group_id = created[0]["id"].as_i64().unwrap();
        let updated = call(
            &st,
            "db:updateTagGroup",
            &[json!({ "id": group_id, "name": "g2", "tagIds": [1, 2] })],
        )
        .unwrap();
        assert_eq!(updated[0]["name"], "g2");
        assert_eq!(updated[0]["tags"].as_array().unwrap().len(), 2);
        let deleted = call(&st, "db:deleteTagGroup", &[json!({ "id": group_id })]).unwrap();
        assert_eq!(deleted, json!([]));

        assert_eq!(call(&st, "db:getSmartFolders", &[]).unwrap(), json!([]));
        let saved = call(
            &st,
            "db:saveSmartFolder",
            &[json!({ "name": "sf1", "filter": { "all": ["alpha"], "any": [], "none": ["beta"] } })],
        )
        .unwrap();
        assert_eq!(saved.as_array().unwrap().len(), 1);
        assert_eq!(saved[0]["name"], "sf1");
        assert_eq!(saved[0]["filter"]["all"], json!(["alpha"]));
        assert_eq!(saved[0]["filter"]["none"], json!(["beta"]));
        let folder_id = saved[0]["id"].as_i64().unwrap();
        assert!(call(&st, "db:saveSmartFolder", &[json!({ "name": "   " })]).is_err());
        let after_delete = call(&st, "db:deleteSmartFolder", &[json!(folder_id)]).unwrap();
        assert_eq!(after_delete, json!([]));
        drop(st);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn ipc_retag_clear_and_errors() {
        let root = test_root();
        let st = AppState::new_for_test(root.join("userdata"));
        // 未オープン時の返り値
        assert_eq!(call(&st, "db:clear", &[]).unwrap(), json!(false));
        assert_eq!(call(&st, "images:retag", &[json!([1])]).unwrap(), json!(0));
        assert_eq!(call(&st, "scan:resume", &[]).unwrap(), Value::Null);
        assert!(call(&st, "lib:sync", &[]).unwrap()["added"] == 0);

        open_lib(&st, &root.join("lib"));
        exec(
            &st,
            "INSERT INTO images (filepath, processed) VALUES ('C:/a.png', 1), ('C:/b.png', 0);\n             INSERT INTO tags (name) VALUES ('alpha');\n             INSERT INTO smart_folders (name, filter) VALUES ('sf', '{}');",
        );
        // images:retag は指定画像を未処理に戻す
        assert_eq!(call(&st, "images:retag", &[json!([1])]).unwrap(), json!(1));
        assert_eq!(query_i64(&st, "SELECT processed FROM images WHERE id = 1"), 0);
        assert_eq!(call(&st, "scan:resume", &[]).unwrap(), Value::Null);

        assert_eq!(call(&st, "db:clear", &[]).unwrap(), json!(true));
        assert_eq!(call(&st, "db:getImageCount", &[]).unwrap(), json!(0));
        assert_eq!(call(&st, "db:getTags", &[]).unwrap(), json!([]));
        assert_eq!(call(&st, "db:getSmartFolders", &[]).unwrap(), json!([]));

        let err = call(&st, "no:suchChannel", &[]).unwrap_err();
        assert!(err.contains("Unsupported IPC channel"));
        drop(st);
        let _ = fs::remove_dir_all(root);
    }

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
