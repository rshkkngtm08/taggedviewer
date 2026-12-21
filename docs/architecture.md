# アーキテクチャ

TaggedViewer の現行構成をまとめる。実装の一次情報はコード。
シェルは Tauri 2 (Rust) 版で、Rust は `src-tauri/`、フロントのビルドは `ui/`、共有 UI は
`src/renderer/src` にある。Electron 版 (v1 系) の実装は撤去済み。

## プロセス構成

Tauri の 1 プロセス (Rust) と WebView2 のレンダラーで動く。重い処理はスレッドで行う。

| 場所                          | 役割                                                                |
| :---------------------------- | :------------------------------------------------------------------ |
| Rust メイン (`src-tauri/src/main.rs`) | ウィンドウ、`media` プロトコル、IPC (`ipc_invoke`)          |
| スキャン・タグ付け (`scan.rs`)| ディレクトリ走査、DB 同期、タグ付けキュー                           |
| ファイル監視 (`watch.rs`)     | `notify-debouncer-full` による監視と差分の DB 反映 (2 秒デバウンス)  |
| プロンプト索引 (`prompt.rs`)  | PNG 抽出、FTS5 索引化、6 秒遅延の自動索引                            |
| レンダラー (`src/renderer/src`)| 共有の React UI。`ui/shim.ts` が `window.electron` を橋渡し    |
| Tauri 設定 (`ui`)             | Vite ビルド。`lib/media` の import だけ `ui/media.ts` に差し替える    |

- レンダラーは既存の React コードをそのまま流用する。`shim.ts` が
  `window.electron.ipcRenderer` (invoke / send / on / removeAllListeners) を
  `invoke('ipc_invoke', { channel, args })` と `event.listen` に橋渡しする
- 推論は `infer.rs` (`ort` crate、DirectML → CPU フォールバック)。fp16 モデルがあれば
  DirectML で fp16、CPU フォールバックは fp32 を使う。初回取得は GitHub Releases の
  事前リリース `models-wd14-v1` の fp16 を先に試し、失敗時は Hugging Face の fp32 に落とす
- サムネイル生成は `thumb.rs`。fast 経路は Windows の Shell サムネイル API
  (`IShellItemImageFactory::GetImage`、`SIIGBF_RESIZETOFIT`) とアンシャープ (`wic.rs`)、
  失敗時は `image` クレートのデコードに落ちる
- DB は `db.rs` (`rusqlite` bundled)。接続は 1 本で Mutex が持つ。スキーマは
  Electron 版と同じバージョン 1 (`PRAGMA user_version`)
- タグ付けキュー・監視・プロンプト索引はそれぞれ別スレッドで動く。`prompt:index` は
  `spawn_blocking` で実行し、画面を止めずに完了結果だけ返す

### 画像の表示

独自プロトコル `media` (`src-tauri/src/media.rs`) を使う。Windows では
`http://media.localhost/<path>?size=thumb` の形になる (`ui/media.ts`)。

- 返してよいのは DB に登録済みの画像パスだけ (`db::is_registered`)。未登録は 403
- `?size=thumb` はサムネイルを返す。要件は「縦横の長い方を最長 (256px) とし、縦横比を保ったまま
  正方形の枠に収める (切り抜かない)」で、fast / high の両経路で長辺を 256 に揃える。キャッシュは
  `<userData>/thumbnails/<md5 先頭 2 文字>/<md5>.jpg`
- キャッシュキーはパス + サイズ + mtime + 画質。書き込みは一時ファイル → rename。
  キャッシュの上限は 512MB で、超えたら更新日時の古いファイルから消す (5 分間隔、読んだら mtime を更新)。
  `thumbnailQuality = high` は `image` クレートでデコードして同じ規則 (`fit_inside`) で縮小する
- fast 経路 (Shell) と slow 経路 (`image` クレート) はどちらも `fit_inside` で長辺を 256px に
  揃え、縦横比を保ったまま正方形の枠に収める (中央切り抜きはしない)。表示側の `object-cover` が
  グリッドの正方形に収める

## データの置き場所

| パス                                             | 内容                                            |
| :----------------------------------------------- | :---------------------------------------------- |
| `<ライブラリ>/.taggedviewer/taggedviewer.sqlite` | 画像・タグ・設定・タググループ (ライブラリごと) |
| `<userData>/poc-state.json`                      | 最後に開いたライブラリ                          |
| `<userData>/models/`                             | WD14 のモデル (`wd-v1-4-convnext-tagger-v2.onnx` / `.fp16.onnx`) と `selected_tags.csv` |
| `<userData>/thumbnails/`                         | サムネイルキャッシュ                            |
| `<userData>/.migrated-from-electron`             | Electron 版からの引き継ぎを済ませた印         |

`<userData>` は `%APPDATA%\com.antigravity.taggedviewer` (identifier の本番値)。
`poc-state.json` は旧 PoC 時代のファイル名のままで、既存の保存内容を読めるように残している。

## データベース

`db.rs` が接続を 1 本だけ持つ。接続時に WAL、`synchronous=NORMAL`、`temp_store=MEMORY`、
64MB キャッシュ、`foreign_keys=ON` を設定する。

- スキーマはバージョン 1 (`db.rs` の `init_schema`。旧 Electron 版と同じ形)。
  `user_version` が 0 のときだけ作成し、1 にする。アプリより新しい DB には触らない
- 主要な操作は `*_db(db: &mut DbState, ...)` の内部関数に分けてあり、メモリ内 SQLite で
  単体テストできる (`#[cfg(test)]`)
- タグ一覧はメモリにキャッシュし、書き込み時に `invalidate_tags` で捨てる

| テーブル         | 列                                                                                                     |
| :--------------- | :----------------------------------------------------------------------------------------------------- |
| `images`         | `id`, `filepath` (UNIQUE), `scanned_at`, `file_modified_at`, `processed`, `extension` (生成列) |
| `tags`           | `id`, `name` (UNIQUE), `is_favorite`, `is_hidden`                                                      |
| `image_tags`     | `image_id`, `tag_id`, `score` (PK: image_id + tag_id)                                                  |
| `settings`       | `key`, `value` (JSON 文字列)                                                                           |
| `tag_groups`     | `id`, `name` (UNIQUE)                                                                                  |
| `tag_group_tags` | `group_id`, `tag_id`                                                                                   |
| `smart_folders`  | `id`, `name` (UNIQUE), `filter` (JSON: `{all, any, none}`), `created_at`                               |
| `image_prompts`  | `image_id` (PK), `prompt`, `negative`, `model`, `seed`, `raw`, `indexed_at`                            |

`image_prompts` の本文は FTS5 の外部コンテンツテーブル `image_prompt_fts` に写す (トリガーで同期)。
`raw` は PNG の全テキストチャンクで、`prompt` は A1111 / ComfyUI / NovelAI から取り出した表示用。
FTS5 が使えない SQLite でも起動は止めず、検索だけ空を返す。

- 設定キー: `threadCount`、`language`、`libraryPath`、`watchEnabled`、`thumbnailQuality`
  (`fast` = OS のサムネイル生成、`high` = 画像をデコード。どちらも長い辺を 256px に揃えて
  縦横比を保ち正方形の枠に収める。既定は `fast`)、`slideshowInterval`、
  `slideshowLoop`、`slideshowShuffle`
- 並び順: `date` (`COALESCE(file_modified_at, scanned_at)`)、`name`、`ext`、`random`。
  `name` はファイル名で並べ、同名はフルパスで順を決める。`random` はシードごとに一時テーブル
  `random_order` へ順位を 1 回だけ作って並べる
- タグ絞り込みは `{all, any, none}` の条件。`all` はタグごとの `EXISTS`、`any` は `IN`、
  `none` は `NOT EXISTS` で判定し、すべての条件を AND でつなぐ。総件数は `COUNT(*) OVER ()`
  で一覧と同じクエリから返す

## IPC

チャンネルの一覧は `src/preload/ipc-channels.ts` にあり (テストが Rust の `ipc.rs` と突き合わせる)、レンダラーは
`src/renderer/src/lib/ipc.ts`)。Rust 側は `ipc.rs` の `ipc_invoke(channel, args)` 1 本で受ける。

- 引数は JSON 配列。`args[0]` から順に読む
- 応答は JSON。失敗は文字列のエラー
- 知らないチャンネルはエラーを返す。処理本体は `dispatch(st, channel, args)` に分け、
  テスト用の状態 (`AppState::new_for_test`、`app = None`) で DB 系ハンドラを直接呼べる。
  画面・イベント・別スレッド起動が要る箇所だけ `st.app` が `Some` のときに動く
- 自動更新は `tauri-plugin-updater` を Rust 側から呼び、GitHub Releases の `latest.json` を使う
  (MSIX 版と `TAGGEDVIEWER_OFFLINE=1` では無効)

| 分類         | チャンネル (Rust が処理するもの)                                                                                      |
| :----------- | :-------------------------------------------------------------------------------------------------------------------- |
| アプリ・更新 | `app:getVersion`, `app:checkForUpdates`, `app:downloadUpdate`, `app:installUpdate`                                     |
| ライブラリ   | `lib:open`, `lib:current`, `lib:sync`, `lib:rescan`, `scan:start`, `scan:resume`                                       |
| 一覧・タグ   | `db:getImages`, `db:getImageCount`, `db:getTags`, `db:getTagsForImage`, `db:getImagesByTagFilter`, `db:toggleFavoriteTag`, `db:toggleHiddenTag`, `db:renameTag`, `db:mergeTags`, `db:addTagsToImages`, `db:removeTagsFromImages`, `db:clear` |
| タググループ | `db:getTagGroups`, `db:createTagGroup`, `db:updateTagGroup`, `db:deleteTagGroup`, `db:getSmartFolders`, `db:saveSmartFolder`, `db:deleteSmartFolder` |
| 設定・その他 | `settings:get`, `settings:set`, `dialog:openDirectory`, `shell:showItemInFolder`, `shell:openExternal`, `image:getMetadata`, `thumbs:prefetch` |
| プロンプト   | `prompt:index`, `prompt:getForImage`, `db:searchImagesByPrompt`                                                        |
| 画像・バックアップ | `images:retag`, `images:fileOperation` (コピー / 移動、4 並列), `images:cancelFileOperation`, `db:exportTags`, `db:importTags` |
| メイン → UI  | `scan:start`, `scan:progress`, `scan:complete`, `prompt:progress`, `files:progress`                                    |

## 配布と更新

- **NSIS 版**: `cargo tauri build --bundles nsis` で `TaggedViewer_2.0.0_x64-setup.exe` と
  署名 `.sig` を作る (未署名のため SmartScreen の警告あり)。自動更新は GitHub Releases の
  `latest.json` と署名付き NSIS を使う。公開鍵は `tauri.conf.json` の `plugins.updater.pubkey`
- **Microsoft Store (MSIX) 版**: `tools/package-msix.ps1` が Windows SDK の
  `makeappx` / `makepri` で未署名 MSIX を作る (`windows/msix/AppxManifest.xml`、identity は
  Partner Center の値、capability は `runFullTrust`)。Store が再署名して配信し、アプリ内の
  自動更新は `WindowsApps` 配下では無効になる
- 初回のモデル取得は GitHub Releases の事前リリース `models-wd14-v1` の fp16 を先に試し、
  失敗時は Hugging Face の fp32 へフォールバックする (`infer.rs` の `DEFAULT_FP16_MODEL_URL` /
  `DEFAULT_MODEL_URL`)。**fp16 のリリースは必ず事前リリースにする** (最新にすると updater の
  `latest.json` が取れなくなる)
- リリース CI は `.github/workflows/release.yml` (タグ `v*` または手動)。署名鍵は secret
  `TAURI_SIGNING_PRIVATE_KEY` (パスワードなし)

## 主なデータフロー

### ライブラリを開く

1. `lib:open` がフォルダ選択ダイアログを出し、監視とプロンプト索引を止める
2. `db::open_library` が `.taggedviewer` と SQLite を作成・接続し、`poc-state.json` に最後の
   ライブラリを記録する
3. 同期を別スレッドで開始し、`watchEnabled` が有効なら監視を始める
4. `shim.ts` が 100ms 後にウィンドウを再読み込みし、レンダラーが `settings:get`・
   `lib:current`・`db:getImages` を読む

### 初回スキャンとタグ付け

1. `scan::spawn_sync` が別スレッドで `WalkDir` による走査を行い、`.taggedviewer` と隠し
   フォルダを飛ばす (画像拡張子は jpg / jpeg / png / webp / gif / bmp)
2. `db::sync_registered_files` が新規登録 (processed=0)、mtime 変更で processed=0、
   消えたファイルの削除をまとめて反映し、`scan:complete` を送る
3. `scan::start_queue` が未処理画像を `threadCount` 本のスレッドで推論し、結果を DB に書き込む
   (処理中の画像は claim して二重に拾わない。失敗した画像は未処理のまま残し、次の
   `scan:resume` で再試行する)。進捗は `scan:progress` (`phase: 'tagging'`)、開始時に
   `scan:start`、終了時に `scan:complete`
4. `infer::tag_image` が 448x448 にリサイズして推論し、スコア 0.35 超のタグを返す。モデルが
   `models/` に無ければ初回にダウンロードする。GitHub Releases の事前リリース `models-wd14-v1` の
   fp16 モデルを先に試し、失敗時は Hugging Face の fp32 モデルへフォールバックする。
   `selected_tags.csv` は Hugging Face から取得する (`.part` → サイズ確認 → rename。
   `TAGGEDVIEWER_OFFLINE=1` で無効化、`TAGGEDVIEWER_FP16_MODEL_URL` / `TAGGEDVIEWER_MODEL_URL` /
   `TAGGEDVIEWER_TAGS_URL` で差し替え可)。モデルの読み込みとダウンロードは 1 回だけ

### プロンプトの索引化

1. ライブラリ接続後 6 秒 (`schedule_prompt_index`) と `prompt:index` の呼び出しで索引化する
2. `get_unindexed_prompt_files` が未索引の画像を 200 件ずつ ID カーソルで取る
3. PNG なら先頭 512 KB から tEXt / iTXt を読み、A1111 / ComfyUI / NovelAI の項目を抽出する。
   PNG 以外は読まずに空で索引化する
4. バッチごとに UPSERT し、FTS へはトリガーで反映する。読めなかったファイルは
   `indexed_at = NULL` で残し、次回再試行する
5. 進捗は `prompt:progress` (`current` / `total`、終了時は total=0)

### 自動同期

- `settings:set` で `watchEnabled` が有効になると `watch::start` が監視を始める
- `notify-debouncer-full` で 2 秒待ってイベントをまとめる
- 追加・変更 (mtime 更新で再タグ付け)・削除を DB に反映し、`scan:complete` を送る。
  ディレクトリ削除は配下の登録画像を DB から拾って消す。隠し要素と画像以外は無視する
- 手動の `lib:sync` は追加と削除、`lib:rescan` は全画像を `processed=0` に戻して再タグ付けする

## レンダラー

- `App.tsx` は表示の組み立てに徹し、一覧は `hooks/useLibraryData.ts`、タググループは
  `hooks/useTagGroups.ts`、IPC は `lib/ipc.ts` が担当する
- 画像メタデータは `hooks/useImageMetadata.ts`、画像 URL は `lib/media.ts` (Tauri では
  `ui/media.ts` に差し替え) で共通化
- 一覧は 100 件ずつ読み、`ImageGrid` (`react-virtuoso`) の末尾で追加読み込みする。セルは実
  `button` で、アクセシブル名はファイル名
- プロンプト検索は `PromptSearchBar`。2 文字以上で 250ms のデバウンス後に FTS を引く。
  タグ条件 (AND / OR / NOT) と併用できる
- 複数選択は `lib/selection.ts` (Ctrl でトグル、Shift で範囲)。`SelectionBar` が一括タグ
  追加・削除・未タグに戻すを出す
- 描画中の例外は `ErrorBoundary` が受け、再読み込みを促す
- ユーザー向け文字列は `locales/ja.json` と `en.json` にある

## テストと CI

- Rust 単体テスト (`cd src-tauri && cargo test`、40 件): プロンプトの PNG チャンク読み取りと
  抽出、FTS の索引・検索・再試行、監視差分の DB 反映、サムネイルの縦横比とキャッシュ削除、
  画像メタデータ、タグバックアップの入出力、ファイル操作、モデルダウンロードの `.part`・候補順、
  推論のセッション候補 (DirectML → CPU)、`media` プロトコル、Explorer 引数、外部 URL 検証、
  IPC ハンドラ (`dispatch`。設定・ライブラリ切替・タグ操作・グループ・スマートフォルダ・
  再タグ付け・クリア・エラー系)、Electron 版 userData の移行。メモリ内 SQLite とリポジトリの
  `testimage/sfw.png` を使い、実データは触らない
- E2E (`node tests/e2e.cjs`、通常 44 項目・実モデル 46 項目): OS の一時フォルダに
  ライブラリと userData を作り、通常はオフライン・モデル無しで exe を起動して CDP (9223) で
  IPC を確認する。プロンプト索引・検索・タグ条件・ページング、版・メタデータ・コピー・
  サムネイル (比率と高画質)、監視 (追加・差し替え・削除・サブフォルダ・無視・無効化)、
  設定の永続化 (再起動後)、単一インスタンスを確かめる。`E2E_REAL_MODEL=1` では `test_models/` の
  実モデルで全画像のタグ付けと監視の再タグ付けまで確認する
- フロントのテスト (`npm run test:unit`): lint / typecheck / vitest 134 件 (共有レンダラーの
  コンポーネント・フック・lib と、IPC チャンネル許可リストと Rust の `ipc.rs` の一致)
- CI は `.github/workflows/tauri.yml` (Windows で cargo test / clippy / release build / E2E)、
  `.github/workflows/ci.yml` (lint / typecheck / vitest)、
  `.github/workflows/release.yml` (タグ・手動で NSIS 署名ビルド・MSIX 作成・Release 公開)。
  2026-12-21 に `tauri.yml` は main への push で成功、`release.yml` は main での手動実行と
  `v2.0.0` タグの push で成功し、Release と `latest.json`・MSIX を公開済み
