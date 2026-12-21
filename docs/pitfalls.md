# 開発時の落とし穴

## Tauri: フロントは開発サーバーを使わない

`tauri.conf.json` に `devUrl` が無いので、`cargo tauri dev` は内蔵の静的サーバー (ポート 1430) で
ビルド済みの `poc/tauri/ui/dist` を配信する。フロントを変えたら Vite のビルドをやり直して
再読み込みする。アプリへの引数は `cargo tauri dev -- -- --library <path>` のように `-- --` の後ろに書く。

## Tauri: `media` プロトコルと CSP

画像は `http://media.localhost/<path>?size=thumb` で返す (`poc/tauri/ui/media.ts`)。パスは
セグメント単位でエンコードし、`#` や `?` を含むファイル名でも壊れないようにする。
返してよいのは DB の `images` に登録済みのパスだけで、未登録は 403。DOM の CSP
(`tauri.conf.json` の `app.security.csp`) の `img-src` に `http://media.localhost` を入れ、
`connect-src` に `ipc: http://ipc.localhost` を入れる。CSP を締めると画像が出ない・IPC が
動かないときはここを確認する。

## Tauri: 検証用のリモートデバッグポート

リリースの exe に `--remote-debugging-port` を入れると、どのプロセスからでも WebView を
操作できる。`tauri.conf.json` には書かず、E2E (`poc/tauri/tests/e2e.cjs`) だけが
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223` を付けて起動する。
Playwright はこの CDP に接続し、`window.electron.ipcRenderer.invoke` をそのまま呼ぶ。

WebView2 Runtime 150 以降は、管理者権限 (High Integrity) のホストでは
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` を無視する。GitHub の Windows ランナーは管理者で動くため、
`tauri.yml` と `release.yml` は E2E の前に HKLM ポリシー
`HKLM\SOFTWARE\Policies\Microsoft\Edge\WebView2\AdditionalBrowserArguments` の `taggedviewer.exe` に
`--remote-debugging-port=9223` を設定する。通常のユーザーで動かす手元では環境変数だけでよい。

## Tauri: サムネイルの縦横比

サムネイルは長い辺を 256px とし、縦横比を保ったまま 256x256 の正方形の枠に収める
(中央で切り抜かない。小さい画像も長辺を 256 に揃える)。Shell のサムネイル API は
`SIIGBF_RESIZETOFIT` で縦横比を保った画像を返すが小さい画像は拡大しないので、fast 経路
(`thumb.rs` の `generate_fast`) も Shell の結果に `fit_inside` を掛けてからアンシャープする。
slow 経路 (`generate_slow`) もデコード結果に `fit_inside` を掛ける。どちらも `thumb.rs` /
`wic.rs` の単体テストで固定している。

## Tauri: サムネイルキャッシュ

キャッシュキーはファイルパス + サイズ + mtime + 画質 (`thumb.rs` の `cache_key`)。差し替えた
画像に古いサムネイルは返さない。生成は `.jpg.tmp` に書いてから rename し、同じ画像の同時要求は
キー単位のロックで 1 回にまとめる。キャッシュは 512MB を上限とし、古い mtime のものから
削除する (起動時と 5 分間隔、読み出しで mtime を更新)。

## Tauri: データの置き場所と Electron 版からの移行

userData は identifier の `%APPDATA%\com.antigravity.taggedviewer`。初回起動時に Electron 版の
`%APPDATA%\taggedviewer` (または `TaggedViewer`) から `global-settings.json` と `models/` を
一度だけコピーし、`.migrated-from-electron` を残す (`state.rs`)。サムネイルは移さず作り直す。
identifier を変えると置き場所が変わるので、移行コードもあわせて見直す。

## Tauri: `shim.ts` の引数と戻り値

レンダラーは Electron の preload と同じ `window.electron.ipcRenderer.invoke(channel, ...args)` を
呼ぶ。`poc/tauri/ui/shim.ts` が `invoke('ipc_invoke', { channel, args })` に変換し、Rust の
`ipc.rs` が `args[0]` から読む。チャンネルを増やすときは `ipc-channels.ts` (許可リスト)・
`lib/ipc.ts`・`ipc.rs` の 3 つを揃える。`ondragstart` は shim が `start_file_drag` コマンドへ
繋ぐ。DB 系のハンドラは `AppState::new_for_test` (app = None) で `dispatch` を直接呼ぶ単体テストを
書く。画面・イベント・別スレッド起動は `st.app` が `Some` のときだけ動く。

## Tauri: 本番ログ

開発時と `TAGGEDVIEWER_DEBUG=1` のときだけ `crate::dlog!` が stderr に出す。本番ビルドでは
詳細ログを出さない (`windows_subsystem = "windows"` でコンソールも持たない)。

## SQLite

接続は 1 本だけで、WAL、`synchronous=NORMAL`、`temp_store=MEMORY`、64MB キャッシュ、
`foreign_keys=ON`。終了時 (`RunEvent::Exit`) に `PRAGMA wal_checkpoint(TRUNCATE)` をして閉じる。
スキーマは `user_version` で管理し、アプリより新しい DB には触らない。タグを書き換えたら
`invalidate_tags` でキャッシュを捨てる。DB 関数は `*_db(db: &mut DbState, ...)` に分けて
メモリ内 SQLite でテストする。

## レンダラーの既存の注意 (移行後も有効)

- `useEffect` のコールバックを `async` にしない。自己実行の非同期関数か依存を明示した
  コールバックで書く
- タグ絞り込みは `{all, any, none}`。`all` はタグごとの `EXISTS`、`any` は `IN`、`none` は
  `NOT EXISTS` を AND でつなぐ。総件数は `COUNT(*) OVER ()` で一覧と同じクエリから返す
- 一覧のセルは実 `button` (アクセシブル名はファイル名、複数選択中は `aria-pressed`)
- CSP は `tauri.conf.json`。`img-src` は `'self' data: blob: http://media.localhost` だけ
- ライブラリ切替 (`lib:open`) は監視・プロンプト索引を止め、DB を開き直してウィンドウを
  再読み込みする。停止を忘れると前のライブラリへ書き込む
- Windows のパス区切りは DB と URL で揃える (`scan::normalize_path`)。`media` のパス変換は
  ドライブレターを大文字に揃える (`media.rs` のテストで固定)
- Prettier の "Delete CR": `.gitattributes` は `* text=auto eol=lf`。CRLF を保存しない

## Electron 版の既存の注意 (移行完了まで残る)

- `tests/db*.test.ts` は Node 上で better-sqlite3 を直接ロードする (v13 は Node-API)
- Electron E2E は `tests/e2e/fixtures.ts` の一時ライブラリと一時 userData で起動する
- `media://` の許可制・`media-path.ts` のドライブレター正規化などは Electron 側の実装
  (`src/main`) にある。Rust 側でも同じ規則を実装済み (`media.rs`)
