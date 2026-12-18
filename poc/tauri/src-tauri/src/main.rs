#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

/** 開発時と `TAGGEDVIEWER_DEBUG=1` のときだけ stderr に出すログ */
#[macro_export]
macro_rules! dlog {
    ($($arg:tt)*) => {
        if cfg!(debug_assertions) || std::env::var_os("TAGGEDVIEWER_DEBUG").is_some() {
            eprintln!($($arg)*);
        }
    };
}

mod db;
mod files;
mod infer;
mod metadata;
mod ipc;
mod media;
mod prompt;
mod scan;
mod state;
mod thumb;
mod watch;
#[cfg(windows)]
mod wic;

use tauri::Manager;

use crate::state::AppState;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            // 2 重起動したときは既存のウィンドウを前面に出す
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.show();
                let _ = window.set_focus();
            }
        }))
        .register_uri_scheme_protocol("media", |ctx, request| media::handle_media(ctx, request))
        .invoke_handler(tauri::generate_handler![ipc::ipc_invoke])
        .setup(|app| {
            let handle = app.handle().clone();
            let user_data = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("taggedviewer"));
            std::fs::create_dir_all(&user_data).ok();
            // Electron 版のデータ (前回のライブラリとモデル) を一度だけ引き継ぐ
            if state::migrate_from_electron(&user_data, &state::electron_user_data_candidates()) {
                dlog!("[Migrate] copied Electron userData into {}", user_data.display());
            }
            app.manage(AppState::new(handle.clone(), user_data));
            // 起動時にキャッシュの上限を超えた分を片付ける
            {
                let handle = handle.clone();
                std::thread::spawn(move || {
                    let state = handle.state::<AppState>();
                    thumb::maybe_prune(&state);
                });
            }

            // 起動時に開くライブラリ: --library <path> → 環境変数 → 前回開いたもの
            let args: Vec<String> = std::env::args().collect();
            let lib_arg = args
                .iter()
                .position(|a| a == "--library")
                .and_then(|index| args.get(index + 1))
                .cloned()
                .or_else(|| std::env::var("TAGGEDVIEWER_POC_LIBRARY").ok());

            let state_guard = handle.state::<AppState>();
            let st: &AppState = state_guard.inner();
            let initial = lib_arg.or_else(|| state::load_last_library(&st.user_data));
            if let Some(path) = initial {
                match db::open_library(st, &path) {
                    Ok(opened) => {
                        dlog!("[App] opened library: {opened}");
                        scan::spawn_sync(handle.clone(), true);
                        if db::get_settings(st).map(|s| s.watch_enabled).unwrap_or(false) {
                            watch::start(handle.clone());
                        } else {
                            dlog!("[AutoSync] Settings: watchEnabled=false");
                        }
                        prompt::schedule_prompt_index(handle.clone());
                    }
                    Err(err) => dlog!("[App] failed to open library {path}: {err}"),
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            if let tauri::RunEvent::Exit = event {
                // 終了時に WAL をチェックポイントして接続を閉じる
                let state = app_handle.state::<AppState>();
                db::close(&state);
            }
        });
}
