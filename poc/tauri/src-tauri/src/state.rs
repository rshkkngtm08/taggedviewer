use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64};
use std::sync::{Arc, Mutex};

use tauri::AppHandle;

use crate::db::Tag;
use crate::infer::Model;

pub struct DbState {
    pub conn: rusqlite::Connection,
    pub lib_path: String,
    pub random_key: Option<(String, i64)>,
    pub tags_cache: Option<Vec<Tag>>,
}

pub struct AppState {
    /** Tauri のハンドル。単体テストでは None (画面・イベント・別スレッド起動を行わない) */
    pub app: Option<AppHandle>,
    pub user_data: PathBuf,
    pub models_dir: PathBuf,
    pub db: Mutex<Option<DbState>>,
    pub queue_running: AtomicBool,
    pub generation: AtomicU64,
    pub env: Mutex<Option<ort::environment::Environment>>,
    pub model: Mutex<Option<Model>>,
    /** モデルの読み込み・ダウンロードを 1 回だけにする */
    pub model_init: Mutex<()>,
    /** いま処理中の画像 ID (並列キューで同じ画像を拾わないため) */
    pub claims: Mutex<HashSet<i64>>,
    pub thumb_locks: Mutex<HashMap<String, Arc<Mutex<()>>>>,
    pub prompt_running: AtomicBool,
    pub prompt_epoch: AtomicU64,
    pub watcher: Mutex<Option<crate::watch::Watcher>>,
    /** 画像のコピー / 移動を中止するフラグ */
    pub file_op_canceled: AtomicBool,
}

impl AppState {
    pub fn new(app: AppHandle, user_data: PathBuf) -> Self {
        Self::with_app(Some(app), user_data)
    }

    #[cfg(test)]
    pub fn new_for_test(user_data: PathBuf) -> Self {
        Self::with_app(None, user_data)
    }

    fn with_app(app: Option<AppHandle>, user_data: PathBuf) -> Self {
        Self {
            app,
            models_dir: user_data.join("models"),
            user_data,
            db: Mutex::new(None),
            queue_running: AtomicBool::new(false),
            generation: AtomicU64::new(0),
            env: Mutex::new(None),
            model: Mutex::new(None),
            model_init: Mutex::new(()),
            claims: Mutex::new(HashSet::new()),
            thumb_locks: Mutex::new(HashMap::new()),
            prompt_running: AtomicBool::new(false),
            prompt_epoch: AtomicU64::new(0),
            watcher: Mutex::new(None),
            file_op_canceled: AtomicBool::new(false),
        }
    }

    /** 同じサムネイルを同時に作らないためのキー単位ロック */
    pub fn thumb_lock(&self, key: &str) -> Arc<Mutex<()>> {
        let mut map = self.thumb_locks.lock().unwrap();
        map.entry(key.to_string())
            .or_insert_with(|| Arc::new(Mutex::new(())))
            .clone()
    }
}

fn state_file(user_data: &Path) -> PathBuf {
    user_data.join("poc-state.json")
}

pub fn load_last_library(user_data: &Path) -> Option<String> {
    let read = |path: PathBuf| -> Option<String> {
        let text = std::fs::read_to_string(path).ok()?;
        let value: serde_json::Value = serde_json::from_str(&text).ok()?;
        let path = value.get("lastOpenLibrary")?.as_str()?;
        if path.is_empty() { None } else { Some(path.to_string()) }
    };
    read(state_file(user_data)).or_else(|| read(user_data.join("global-settings.json")))
}

pub fn save_last_library(user_data: &Path, library_path: &str) {
    let path = state_file(user_data);
    let body = serde_json::json!({ "lastOpenLibrary": library_path }).to_string();
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, body).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
    }
}

/** ファイルを上書きせずにコピーする (親ディレクトリも作る)。コピーしたら true */
fn copy_if_missing(src: &std::path::Path, dest: &std::path::Path) -> bool {
    if dest.exists() {
        return false;
    }
    let Some(parent) = dest.parent() else { return false };
    if std::fs::create_dir_all(parent).is_err() {
        return false;
    }
    std::fs::copy(src, dest).is_ok()
}

/**
 * Electron 版の userData から新しいデータ置き場所へ一度だけ移す。
 * 移すのは前回のライブラリ (`global-settings.json`) とモデル (`models/`) だけ。
 * サムネイルは再生成できるので移さない。成功・失敗に関わらず印を残し、次回は何もしない。
 */
pub fn migrate_from_electron(user_data: &Path, legacy_dirs: &[PathBuf]) -> bool {
    let marker = user_data.join(".migrated-from-electron");
    if marker.exists() {
        return false;
    }
    let Some(legacy) = legacy_dirs.iter().find(|dir| dir.is_dir()) else {
        return false;
    };
    let mut migrated = false;
    for name in ["global-settings.json", "poc-state.json"] {
        let src = legacy.join(name);
        if src.is_file() && copy_if_missing(&src, &user_data.join(name)) {
            migrated = true;
        }
    }
    let src_models = legacy.join("models");
    if src_models.is_dir() {
        if let Ok(entries) = std::fs::read_dir(&src_models) {
            for entry in entries.flatten() {
                let path = entry.path();
                if !path.is_file() {
                    continue;
                }
                let Some(name) = path.file_name().and_then(|n| n.to_str()) else { continue };
                if name.ends_with(".part") {
                    continue;
                }
                if copy_if_missing(&path, &user_data.join("models").join(name)) {
                    migrated = true;
                }
            }
        }
    }
    let _ = std::fs::write(&marker, b"migrated");
    migrated
}

/** Electron 版の userData 候補 (`%APPDATA%/taggedviewer` と `%APPDATA%/TaggedViewer`) */
pub fn electron_user_data_candidates() -> Vec<PathBuf> {
    let Some(appdata) = std::env::var_os("APPDATA").map(PathBuf::from) else {
        return Vec::new();
    };
    vec![appdata.join("taggedviewer"), appdata.join("TaggedViewer")]
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("taggedviewer-state-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn migrates_global_settings_and_models_once() {
        let root = temp_dir("migrate");
        let legacy = root.join("legacy");
        let user_data = root.join("new");
        std::fs::create_dir_all(legacy.join("models")).unwrap();
        std::fs::create_dir_all(&user_data).unwrap();
        std::fs::write(
            legacy.join("global-settings.json"),
            r#"{"recentLibraries":["D:\\lib"],"lastOpenLibrary":"D:\\lib"}"#,
        )
        .unwrap();
        std::fs::write(legacy.join("models").join("model.onnx"), b"model").unwrap();
        std::fs::write(legacy.join("models").join("model.onnx.part"), b"partial").unwrap();

        assert!(migrate_from_electron(&user_data, std::slice::from_ref(&legacy)));
        assert_eq!(load_last_library(&user_data).as_deref(), Some("D:\\lib"));
        assert_eq!(std::fs::read(user_data.join("models").join("model.onnx")).unwrap(), b"model");
        assert!(!user_data.join("models").join("model.onnx.part").exists());

        // 2 回目は何もしない (新しく置いたモデルを上書きしない)
        std::fs::write(legacy.join("models").join("model.onnx"), b"old").unwrap();
        assert!(!migrate_from_electron(&user_data, &[legacy]));
        assert_eq!(std::fs::read(user_data.join("models").join("model.onnx")).unwrap(), b"model");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn does_not_migrate_when_no_legacy_exists() {
        let root = temp_dir("nomigrate");
        let user_data = root.join("new");
        std::fs::create_dir_all(&user_data).unwrap();
        assert!(!migrate_from_electron(&user_data, &[root.join("missing")]));
        assert!(!user_data.join(".migrated-from-electron").exists());
        let _ = std::fs::remove_dir_all(&root);
    }
}
