# アーキテクチャ

TaggedViewer の現行構成 (v1.0.0) をまとめる。実装の一次情報はコード。

## プロセス構成

Electron のメイン・レンダラー・プリロードに加え、推論とサムネイル生成専用の UtilityProcess で動く。

| プロセス           | 入口                                                           | 役割                                                |
| :----------------- | :------------------------------------------------------------- | :-------------------------------------------------- |
| メイン             | `src/main/index.ts` → `main-app.ts`                            | ウィンドウ、DB、スキャン、IPC、更新確認             |
| 推論ワーカー       | `src/main/index.ts --worker-mode` → `worker-app.ts`            | WD14 の ONNX 推論と画像前処理                       |
| サムネイルワーカー | `src/main/index.ts --thumbnail-worker` → `thumbnail-worker.ts` | `sharp` による 256px JPEG の生成                    |
| レンダラー         | `src/renderer/src/main.tsx` → `App.tsx`                        | React UI                                            |
| プリロード         | `src/preload/index.ts`                                         | 許可リスト付きの IPC だけを公開                     |

- `index.ts` は `electron` の `app` などをトップレベル import しない。`--worker-mode` のときだけ
  `worker-app.ts` を動的 import する (UtilityProcess でのクラッシュ回避)
- ワーカーは `src/main/wd14.ts` が `utilityProcess.fork` で起動する。`utilityProcess` が無い
  テスト環境では `child_process.fork` にフォールバックする
- ワーカーは 5 分間アイドルで終了する。モデルは初回に Hugging Face
  (`SmilingWolf/wd-v1-4-convnext-tagger-v2`) から取得する
- サムネイルワーカーは `src/main/thumbnail-service.ts` が初回要求時に起動し、60 秒アイドルで
  終了する。起動失敗・異常終了・応答なしのときはメインプロセス内の `sharp` で生成して返す
  (UI を壊さないためのフォールバック)
- レンダラーは `sandbox: true` で動く。preload は `src/preload/ipc-channels.ts` の許可リストに
  ある invoke / send / 受信チャンネルだけを中継し、一覧外は拒否する。一覧は main のハンドラと
  `ipc-channels.test.ts` で突き合わせている

### 画像の表示

独自プロトコル `media://` を使う (`src/main/main-app.ts`)。

- 返してよいのは DB に登録済みの画像パスだけ (`src/main/media-allow.ts`)。一度許可した
  パスはメモリに覚え、ライブラリ切替時に捨てる
- サムネイルのキャッシュキーはパス + サイズ + mtime + 画質設定。書き込みは一時ファイル → rename
- URL からパスを戻すのは `mediaPathFromUrl` (`src/main/media-path.ts`)。Windows の
  ドライブレターは URL のホストに来る (`media://c/images/a.png`)。POSIX の絶対パスは URL の
  正規化で最初のセグメントがホストになる (`media://tmp/lib/a.png`) ので、ホストを頭に戻す
- `media://<path>` はファイルをそのまま返す
- `?size=thumb` はサムネイルの JPEG を返す。まず OS のサムネイル生成 (Windows は
  WIC、macOS は QuickLook) を使い (`createOsThumbnailBuffer`)、眠いので sharp の
  アンシャープをかける。使えない環境・形式・失敗時はサムネイルワーカーに依頼し
  (`ThumbnailService`)、`<userData>/thumbnails/<md5 の先頭 2 文字>/<md5>.jpg` にキャッシュする
- サムネイルは元画像の縦横比を保ったまま最大 256 px で生成する (グリッドは `object-cover` で表示)
- キャッシュキーはパス + サイズ + mtime + 画質設定 (`fast` / `high`)。差し替えた画像・
  画質を変えた後は別のキーになるので、古いサムネイルを返さない。書き込みは一時ファイル →
  rename で、容量の上限 (既定 512 MB) を超えたら最後に使われたのが古いものから消す
- キャッシュは `src/main/thumbnail-cache.ts` が管理する。既定の上限は 512 MB で、超えたら
  mtime の古いものから消す。キャッシュを読んだときに mtime を更新するので、使っている
  サムネイルは残る。掃除は起動時と書き込み後に 5 分間隔で 1 回
- 表示範囲の先は `thumbs:prefetch` で温める (`src/main/thumbnail-warm.ts`、同時 3 枚、
  スクロールの 250ms 後に 60 枚先まで)。登録済みのパスだけを受け付ける
- 新規・更新で登録した画像は、登録直後に `warmImportedThumbnails` で先読みする
  (`src/main/thumbnail-pipeline.ts`、同時 3 枚、`await` しない)。キャッシュが上限の 80% を
  超えているときは生成しない。ライブラリ切替時は `cancelWarmThumbnails` で打ち切る。
  既存 DB の全件は先読みせず、`thumbs:prefetch` とオンデマンド生成に任せる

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

- `db/schema.ts`: スキーマの連番マイグレーション (`MIGRATIONS`)。適用位置は
  `PRAGMA user_version` で持ち、接続時に `initSchema` が未適用のものだけを流す
- `db/queries/*`: クエリをドメイン別に分ける (`library` / `tags` / `prompts` /
  `settings` / `tag-groups` / `smart-folders` / `maintenance` / `order` /
  `tag-filter` / `image-page`)。`db/queries.ts` は再 export だけのバレル。接続
  インスタンスごとに `prepare` をキャッシュする (`db/statements.ts`)。タグ一覧は件数
  集計が重いのでメモリにキャッシュし、書き込み時に `invalidateTagsCache()` で捨てる
- `db/sync.ts`: スキャン結果の登録 (`addFilesInBatches`) と `syncLibrary`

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
  (`fast` = OS のサムネイル生成、`high` = sharp。既定は `fast`)、`slideshowInterval`、
  `slideshowLoop`、`slideshowShuffle`
- 並び順: `date` (`COALESCE(file_modified_at, scanned_at)`)、`name`、`ext`、`random`。
  `name` は表示と一致するようファイル名で並べ、同名はフルパスで順を決める。
  `random` はページごとに引き直すと重複・欠落するので、シードごとに一時テーブル
  `random_order` へ順位を 1 回だけ作って並べる
- タグ絞り込みは `{all, any, none}` の条件。`all` はタグごとの `EXISTS`、`any` は `IN`、
  `none` は `NOT EXISTS` で判定し、すべての条件を AND でつなぐ。旧来の AND 絞り込みは
  `getImagesByTags` が `all` だけの条件に委譲する。総件数は `COUNT(*) OVER ()` で一覧と同じ
  クエリから返す
- 主なインデックス: `idx_images_date` (式インデックス)、`idx_images_file_modified_at`、
  `idx_images_scanned_at`、`idx_images_extension` (`extension, filepath`)、`idx_image_tags_tag_id`、
  `idx_image_tags_composite` (`tag_id, image_id`)、`idx_image_tags_image_id`、`idx_tags_name`
- 接続とステートメントの型は `src/main/db/statements.ts` の `SqliteDatabase` /
  `SqliteStatement`。`prepare` は接続ごとにキャッシュし、`run` / `get` / `all` は `unknown` を
  返すので、行の形はクエリを書く側で確かめる
- タグのバックアップ (`db:exportTags` / `db:importTags`) は、タグの設定と画像の絶対パス・タグを
  JSON に書き出す (`src/main/tag-backup.ts` が形式の検証を持つ)。読み込みは今のライブラリに
  同じパスがある画像にだけ関連を戻し、タグは名前で作り直す。無い画像は数えて飛ばす

## IPC

ハンドラは `src/main/ipc/*` (`library` / `images` / `tags` / `prompts` / `settings` /
`app`)。`src/main/ipc.ts` は初期化と共通処理 (`stopBackgroundTasks` / `checkAutoSync` /
`schedulePromptIndex`) を持ち、`IpcContext` を各モジュールへ渡す。UI 側は
`src/renderer/src/lib/ipc.ts` の型付きクライアント経由で
呼び、`useIpc.ts` がイベント購読とスキャン状態を持つ。ハンドラ登録は最初のウィンドウで
1 回だけ行い、以降は `currentWindow` を差し替える。

ワーカーや IPC で届く値は `unknown` として受け取り、形を確かめてから使う。レンダラーが
受け取る更新情報・画像メタデータの型は `src/shared/types.ts` に置く。`on` は購読側の
リスナーから引数の型を推論する。`scan:start` は開いているライブラリの内側のパスだけを
受け付ける (`src/main/scan-target.ts`)。

| 分類         | チャンネル                                                                                                                                                                                                                  |
| :----------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ライブラリ   | `lib:open`, `lib:current`, `lib:sync`, `lib:rescan`                                                                                                                                                                        |
| スキャン     | `scan:start`, `scan:resume`                                                                                                                                                                                                 |
| 画像・タグ   | `db:exportTags`, `db:importTags`, `db:getImages` (一覧と総件数), `db:getImageCount`, `db:getTags`, `db:getImagesByTagFilter` (AND / OR / NOT の条件で一覧と総件数), `db:getTagsForImage`, `db:toggleFavoriteTag`, `db:toggleHiddenTag`, `db:mergeTags`, `db:renameTag`, `db:clear` |
| タググループ | `db:createTagGroup`, `db:updateTagGroup`, `db:deleteTagGroup`, `db:getTagGroups`, `db:getSmartFolders`, `db:saveSmartFolder`, `db:deleteSmartFolder`                                                                          |
| 設定・その他 | `settings:get`, `settings:set`, `dialog:openDirectory`, `shell:showItemInFolder`, `shell:openExternal`, `image:getMetadata`, `app:getVersion`, `app:checkForUpdates`                                                        |
| 更新         | `app:downloadUpdate`, `app:installUpdate`                                                                                                                                                                                   |
| 先読み・検索 | `thumbs:prefetch`, `db:searchImagesByPrompt` (タグ条件を任意で受け取り、一覧と総件数を返す), `prompt:getForImage`, `prompt:index`                                                                                     |
| 一括操作     | `db:addTagsToImages`, `db:removeTagsFromImages`, `images:retag`, `images:fileOperation` (選択画像のコピー / 移動、4 並列),
  `images:cancelFileOperation`                                                                                                    |
| メイン → UI  | `scan:start`, `scan:progress`, `scan:complete`, `prompt:progress`, `files:progress`, `app:update-available`, `app:update-not-available`, `app:download-progress`, `app:update-downloaded`                                                     |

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

### プロンプトの索引化

1. ライブラリ接続後 6 秒 (同期の 3 秒遅延とは別) に `runPromptIndex` が動く。手動の
   `lib:sync` / `lib:rescan` と `scan:start` の後にも予約する
2. `getUnindexedImageFiles` が `image_prompts` に無い (または `indexed_at` が NULL の) 画像を
   200 件ずつ取る
3. `readPromptText` が PNG の先頭 512 KB を読み、`extractPromptFields` が prompt / negative /
   model / seed と全文 (`raw`) を作る
4. バッチごとに `saveImagePrompts` で UPSERT し、FTS へはトリガーで反映する。読めなかった
   ファイルは空の行と `indexed_at = NULL` を書き、次回の起動で再試行する
5. 進捗は `prompt:progress` (`current` / `total`、終了時は total=0)

### 自動同期

- `settings:set` で `watchEnabled` が有効になると `WatcherService` (chokidar) が動く
- 起動時の同期は `did-finish-load` の 3 秒後に開始する (UI 描画と競合させない)
- 監視は `awaitWriteFinish` 1 秒、イベントは 2 秒デバウンスして追加・削除をまとめて反映する
- 手動の `lib:sync` は追加と削除、`lib:rescan` は全画像を `processed=0` に戻して再タグ付けする

## レンダラー

- `App.tsx` は表示の組み立てに徹し、一覧は `hooks/useLibraryData.ts`、タググループは
  `hooks/useTagGroups.ts`、IPC は `lib/ipc.ts` が担当する
- 画像メタデータは `hooks/useImageMetadata.ts`、`media://` の URL は `lib/media.ts` で共通化
- 一覧は 100 件ずつ読み、`ImageGrid` (`react-virtuoso`) の末尾で追加読み込みする。セルは実
  `button` で、アクセシブル名はファイル名。複数選択できるときは `aria-pressed` が選択状態を持つ
- `Sidebar` はタグ検索・お気に入り・非表示・タググループを表示する
- `ImageViewer` は Lightbox。PNG メタデータは `image:getMetadata` で取得して表示する。
  詳細パネルを開いたときに `prompt:getForImage` で索引済みプロンプトを取り、
  「同じプロンプトで探す」を出す
- プロンプト検索は `PromptSearchBar`。2 文字以上で 250ms のデバウンス後に FTS を引く
  (`useLibraryData` の `promptMode`)。タグ条件 (AND / OR / NOT) が付いていれば、
  プロンプト検索の結果も同じ条件で絞る
- 複数選択は `lib/selection.ts` (Ctrl でトグル、Shift で範囲)。選択は画像 ID で持ち、
  絞り込みが変わったら解除する。`SelectionBar` が一括タグ追加・削除・未タグに戻すを出す。
  `Ctrl/Cmd+A` は**読み込み済み**の画像だけを選ぶ (数千枚を誤って一括操作しないため)。
  「未タグに戻す」は枚数を出して確認する
- 描画中の例外は `ErrorBoundary` が受け、再読み込みを促す。メイン側の未処理の拒否・例外は
  `process-errors.ts` がログに残す
- `Slideshow`、`SettingsModal`、`TagGroupModal`、`UpdateNotification` は独立コンポーネント。
  `TagGroupModal` のタグ一覧は `VirtuosoGrid` で仮想化している
- ユーザー向け文字列は `locales/ja.json` と `en.json` にある
- CSP は `renderer/index.html` の meta タグ。`img-src` は `'self' data: media: blob:` だけで、
  外部 URL の画像は読まない

## テストと CI

- `npm run typecheck` は `tsconfig.json` の `include` (`src` / `tests` / `bench`) をすべて
  型チェックする。`@renderer/*` は `src/renderer/src/*` を指す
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
  Linux では `--no-sandbox` を付ける (Ubuntu 24.04 の非特権ユーザー名前空間の制限)。
  起動引数の組み立ては `buildLaunchArgs` に切り出し、`launch.spec.ts` で固定している
- CI (`.github/workflows/ci.yml`): Ubuntu + Node 22 の `test` ジョブが `npm ci` → lint → build
  (typecheck を内包) → `npx vitest run`。lint / typecheck の二重実行はしない。`e2e` ジョブは
  ubuntu-24.04 で `xvfb-run` 上にビルド済みアプリを起動して Playwright を回し、失敗時は
  `playwright-report/` を artifact に残す。`npm ci` の postinstall (`install-app-deps`) が
  better-sqlite3 を Electron 向けに組み直すため、Playwright のワーカー (Node) 用に
  `npm rebuild better-sqlite3` で戻す (v13 は Node-API なので Electron からも読める)
- 定期実行 (`.github/workflows/integrity.yml`): 毎週月曜 03:00 JST (日曜 18:00 UTC) と
  `workflow_dispatch` で、windows-2022 上で `npm ci` → `npm run build` →
  `RUN_INTEGRITY=1 npx vitest run src/main/integrity.test.ts` を回す。既定の CI では skip して
  いる実モデル推論をここでだけ検証する。モデルは `out/test-user-data/models` を
  `actions/cache` に載せ、初回だけダウンロードする。テストは検証用の `testimage/sfw.png` と
  Electron のバイナリ (`npx electron --version` で先に取得) を使い、前提が無ければ失敗する。
  ランナーには GPU が無いので推論は CPU になる (`src/main/inference-session.ts` が
  GPU の provider で作れなかったときに CPU で作り直す)
- リリース (`.github/workflows/release.yml`): `v*` タグの push または手動実行 (workflow_dispatch) で、
  Windows ランナーが lint → `npm run build` (typecheck を内包) → `npx vitest run` →
  `electron-builder --win --publish always` を実行する。`test:unit` は lint / typecheck を
  再実行するため CI では使わない。`node_modules` (キーは `package.json` と `package-lock.json` の
  ハッシュ) と electron-builder のツールをキャッシュし、ヒット時は `npm ci` を飛ばす
  (実測 5 分 07 秒 → 3 分 46 秒)。`--publish always` が作るのはドラフト Release で、
  公開するまで `releases/latest` には出ない

## 依存の実態

- 使用: `better-sqlite3`、`sharp`、`onnxruntime-node`、`chokidar`、`react-virtuoso`、
  `electron-updater`、`lucide-react`、`i18next`
- `jimp`、`lowdb`、`clsx`、`tailwind-merge`、`@types/chokidar` は未使用のため削除済み
