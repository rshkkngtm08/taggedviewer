# アーキテクチャ

TaggedViewer の現行構成 (v0.4.0) をまとめる。実装の一次情報はコード。

## プロセス構成

Electron のメイン・レンダラー・プリロードに加え、推論とサムネイル生成専用の UtilityProcess で動く。

| プロセス           | 入口                                                           | 役割                                                |
| :----------------- | :------------------------------------------------------------- | :-------------------------------------------------- |
| メイン             | `src/main/index.ts` → `main-app.ts`                            | ウィンドウ、DB、スキャン、IPC、更新確認             |
| 推論ワーカー       | `src/main/index.ts --worker-mode` → `worker-app.ts`            | WD14 の ONNX 推論と画像前処理                       |
| サムネイルワーカー | `src/main/index.ts --thumbnail-worker` → `thumbnail-worker.ts` | `sharp` による 256px JPEG の生成                    |
| レンダラー         | `src/renderer/src/main.tsx` → `App.tsx`                        | React UI                                            |
| プリロード         | `src/preload/index.ts`                                         | `@electron-toolkit/preload` の `electronAPI` を公開 |

- `index.ts` は `electron` の `app` などをトップレベル import しない。`--worker-mode` のときだけ
  `worker-app.ts` を動的 import する (UtilityProcess でのクラッシュ回避)
- ワーカーは `src/main/wd14.ts` が `utilityProcess.fork` で起動する。`utilityProcess` が無い
  テスト環境では `child_process.fork` にフォールバックする
- ワーカーは 5 分間アイドルで終了する。モデルは初回に Hugging Face
  (`SmilingWolf/wd-v1-4-convnext-tagger-v2`) から取得する
- サムネイルワーカーは `src/main/thumbnail-service.ts` が初回要求時に起動し、60 秒アイドルで
  終了する。起動失敗・異常終了・応答なしのときはメインプロセス内の `sharp` で生成して返す
  (UI を壊さないためのフォールバック)

### 画像の表示

独自プロトコル `media://` を使う (`src/main/main-app.ts`)。

- `media://<path>` はファイルをそのまま返す
- `?size=thumb` はサムネイルの JPEG を返す。まず OS のサムネイル生成 (Windows は
  WIC、macOS は QuickLook) を使い (`createOsThumbnailBuffer`)、眠いので sharp の
  アンシャープをかける。使えない環境・形式・失敗時はサムネイルワーカーに依頼し
  (`ThumbnailService`)、`<userData>/thumbnails/<md5 の先頭 2 文字>/<md5>.jpg` にキャッシュする
- サムネイルは元画像の縦横比を保ったまま最大 256 px で生成する (グリッドは `object-cover` で表示)
- キャッシュキーはファイルパスのみ。同じパスで画像の中身が変わっても古いサムネイルが返る

## データの置き場所

| パス                                             | 内容                                            |
| :----------------------------------------------- | :---------------------------------------------- |
| `<ライブラリ>/.taggedviewer/taggedviewer.sqlite` | 画像・タグ・設定・タググループ (ライブラリごと) |
| `<userData>/global-settings.json`                | 最近開いたライブラリ、最後に開いたライブラリ    |
| `<userData>/models/`                             | WD14 の `model.onnx` と `selected_tags.csv`     |
| `<userData>/thumbnails/`                         | サムネイルキャッシュ                            |

旧バージョンの `<userData>/taggedviewer-db-v2.sqlite` があれば、起動時にライブラリへコピーし、
元ファイルを `.migrated` にリネームする (`dbManager.tryMigrateLegacy`)。

## データベース

`DatabaseManager` (`src/main/db/connection.ts`) が接続を 1 本だけ持つ。接続時に WAL、
`synchronous=NORMAL`、`temp_store=MEMORY`、64MB キャッシュを設定する。

- `db/schema.ts`: スキーマ作成と旧 DB の不足列補完
- `db/queries.ts`: クエリ。接続インスタンスごとに `prepare` をキャッシュする
  (`db/statements.ts`)。タグ一覧は件数集計が重いのでメモリにキャッシュし、
  書き込み時に `invalidateTagsCache()` で捨てる
- `db/sync.ts`: スキャン結果の登録 (`addFilesInBatches`) と `syncLibrary`

| テーブル         | 列                                                                               |
| :--------------- | :------------------------------------------------------------------------------- |
| `images`         | `id`, `filepath` (UNIQUE), `hash`, `scanned_at`, `file_modified_at`, `processed` |
| `tags`           | `id`, `name` (UNIQUE), `is_favorite`, `is_hidden`                                |
| `image_tags`     | `image_id`, `tag_id`, `score` (PK: image_id + tag_id)                            |
| `settings`       | `key`, `value` (JSON 文字列)                                                     |
| `tag_groups`     | `id`, `name` (UNIQUE)                                                            |
| `tag_group_tags` | `group_id`, `tag_id`                                                             |

- 設定キー: `threadCount`、`language`、`libraryPath`、`watchEnabled`、`thumbnailQuality`
  (`fast` = OS のサムネイル生成、`high` = sharp。既定は `fast`)
- 並び順: `date` (`COALESCE(file_modified_at, scanned_at)`)、`name`、`ext`、`random`
- タグ絞り込みは AND。選択タグ数と `COUNT(DISTINCT tag_id)` の一致で判定する
- 主なインデックス: `idx_images_date` (式インデックス)、`idx_images_file_modified_at`、
  `idx_images_scanned_at`、`idx_image_tags_tag_id`、`idx_image_tags_composite` (`tag_id, image_id`)、
  `idx_image_tags_image_id`、`idx_tags_name`

## IPC

ハンドラは `src/main/ipc.ts`。UI 側は `src/renderer/src/lib/ipc.ts` の型付きクライアント経由で
呼び、`useIpc.ts` がイベント購読とスキャン状態を持つ。ハンドラ登録は最初のウィンドウで
1 回だけ行い、以降は `currentWindow` を差し替える。

| 分類         | チャンネル                                                                                                                                                                                                                  |
| :----------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ライブラリ   | `lib:open`, `lib:switch`, `lib:getRecent`, `lib:current`, `lib:sync`, `lib:rescan`, `lib:cleanup`                                                                                                                           |
| スキャン     | `scan:start`, `scan:resume`                                                                                                                                                                                                 |
| 画像・タグ   | `db:getImages`, `db:getImageCount`, `db:getTags`, `db:getImagesByTags` (一覧と総件数を返す), `db:getTagsForImage`, `db:toggleFavoriteTag`, `db:toggleHiddenTag`, `db:clear`, `db:resetProcessed`, `db:maintenance:fixDates` |
| タググループ | `db:createTagGroup`, `db:updateTagGroup`, `db:deleteTagGroup`, `db:getTagGroups`                                                                                                                                            |
| 設定・その他 | `settings:get`, `settings:set`, `dialog:openDirectory`, `shell:showItemInFolder`, `shell:openExternal`, `image:getMetadata`, `app:getVersion`, `app:checkForUpdates`                                                        |
| 更新         | `app:downloadUpdate`, `app:installUpdate`                                                                                                                                                                                   |
| メイン → UI  | `scan:start`, `scan:progress`, `scan:complete`, `app:update-available`, `app:update-not-available`, `app:download-progress`, `app:update-downloaded`                                                                        |

`ondragstart` だけは `ipcRenderer.send` (メイン側は `ipcMain.on`)。

## 主なデータフロー

### ライブラリを開く

1. `lib:open` がフォルダ選択ダイアログを出し、`stopBackgroundTasks` で監視・キュー・同期を止める
2. `dbManager.connect` が `.taggedviewer` と SQLite を作成・接続する
3. `globalSettings` に履歴を追加し、`checkAutoSync` を呼ぶ
4. ウィンドウをリロードし、レンダラーが `settings:get`・`lib:current`・`db:getImages` を読む

### 初回スキャンとタグ付け

1. `scan:start` が `scanDirectory` で画像を列挙する (Dirent、`stat` は 32 並行、
   サブディレクトリは 4 並行)
2. 500 件ずつ `addFilesInBatches` で登録し、`scan:progress` を送る
3. `processQueue` が未処理画像を単一ワーカーへ `threadCount` 件ずつ同時投入して処理する
   (設定上の表示は「並列処理数」)。進捗は `phase: 'tagging'` 付きの `scan:progress` で送り、
   UI は残り枚数と 1 枚 400 ms の実測値から完了までの目安時間を出す (`lib/eta.ts`)
4. `tagger.ts` → `wd14.ts` → UtilityProcess が 448x448 に変換して推論し、スコア 0.35 超のタグを返す
5. 結果は 10 件ごとに `processImageResultsBulk` でまとめて書き込み、`processed=1` にする

### 自動同期

- `settings:set` で `watchEnabled` が有効になると `WatcherService` (chokidar) が動く
- 起動時の同期は `did-finish-load` の 3 秒後に開始する (UI 描画と競合させない)
- 監視は `awaitWriteFinish` 1 秒、イベントは 2 秒デバウンスして追加・削除をまとめて反映する
- 手動の `lib:sync` は追加と削除、`lib:rescan` は全画像を `processed=0` に戻して再タグ付けする

## レンダラー

- `App.tsx` は表示の組み立てに徹し、一覧は `hooks/useLibraryData.ts`、タググループは
  `hooks/useTagGroups.ts`、IPC は `lib/ipc.ts` が担当する
- 画像メタデータは `hooks/useImageMetadata.ts`、`media://` の URL は `lib/media.ts` で共通化
- 一覧は 100 件ずつ読み、`ImageGrid` (`react-virtuoso`) の末尾で追加読み込みする
- `Sidebar` はタグ検索・お気に入り・非表示・タググループを表示する
- `ImageViewer` は Lightbox。PNG メタデータは `image:getMetadata` で取得して表示する
- `Slideshow`、`SettingsModal`、`TagGroupModal`、`UpdateNotification` は独立コンポーネント
- ユーザー向け文字列は `locales/ja.json` と `en.json` にある

## テストと CI

- 単体テスト: Vitest。レンダラーは jsdom、`src/main` と `tests/` は
  `// @vitest-environment node` で実行する。`tests/e2e/**` は Playwright 用なので `exclude` で外す
- `src/main/integrity.test.ts` は実モデル推論と `out/` のビルド成果物を使うため、既定では
  `describe.skip`。`RUN_INTEGRITY=1 npm run test:unit` で有効になる
- `tests/` 直下の DB・ソート・移行テスト (`db.test.ts`、`db_simple.test.ts`、`sorting.test.ts`、
  `migration_repro.test.ts`) は `os.tmpdir()` のライブラリへ `dbManager.connect` して実行し、
  CI でも走る。better-sqlite3 v13 は Node-API プリビルドなので Node から直接ロードできる
- E2E: Playwright (`tests/e2e`)。`out/` のビルドが必要。`tests/e2e/fixtures.ts` が一時ライブラリ
  (実 PNG とタグをシード) と一時 `userData` を作るため、実ユーザーのライブラリ・設定は変更しない。
  Windows の起動は `node_modules/electron/dist/electron.exe` を直接指定する (`.cmd` は起動待ちが返らない)。
  現状は手動実行のみで、CI では走らせていない
- CI (`.github/workflows/ci.yml`): Ubuntu + Node 20 で lint → build → `npm run test`
  (`npm run test` は lint と typecheck を再実行してから vitest を走らせる)
- リリース (`.github/workflows/release.yml`): `v*` タグの push または手動実行で、Windows ランナーが
  lint → typecheck → build → `npm run test:unit` → `electron-builder --win --publish always` を実行し
  GitHub Releases へ公開する

## 依存の実態

- 使用: `better-sqlite3`、`sharp`、`onnxruntime-node`、`chokidar`、`react-virtuoso`、
  `electron-updater`、`lucide-react`、`i18next`
- `jimp`、`lowdb`、`clsx`、`tailwind-merge`、`@types/chokidar` は未使用のため削除済み
