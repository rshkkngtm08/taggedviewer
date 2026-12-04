# CHANGELOG

## 2026-12-04

### 移行

- リポジトリを `https://github.com/rshkkngtm08/taggedviewer` へ移した。`electron-builder.yml` の
  publish 先 (`owner`) と、更新確認に使う GitHub API
  (`api.github.com/repos/rshkkngtm08/taggedviewer/releases/latest`)、リリース・リポジトリへの
  リンク (設定画面・更新バナー・README・`docs/showcase.md`) を追随させた

### 追加

- プロンプト (PNG メタデータ) の全文検索を追加した。`image_prompts` と FTS5 の
  `image_prompt_fts` をスキーマに足し、A1111 の `parameters`、ComfyUI のワークフロー JSON、
  NovelAI の `Comment` から prompt / negative / model / seed を取り出す。検索欄は 2 文字以上で
  250ms のデバウンス後に AND 検索し、件数を表示する。索引化は起動 6 秒後にバックグラウンドで
  200 件ずつ進み、進捗を「プロンプトを解析中」として出す。読めなかったファイルは次回の起動で
  再試行する。Lightbox の詳細パネルから「同じプロンプトで探す」ができる
- 複数選択と一括操作を追加した。Ctrl (macOS は Cmd) クリックでトグル、Shift クリックで範囲選択。
  選択バーから一括のタグ追加・タグ削除・未タグに戻す (再タグ付け) ができる。選択は画像 ID で
  持ち、絞り込みを変えたら解除する
- サムネイルの先読みを追加した。表示範囲の先 60 枚 (250ms のデバウンス、同時 3 枚) を
  `thumbs:prefetch` で温め、起動直後は先頭 48 枚を先に生成する。登録済みのパスだけを受け付ける

### 改善

- サムネイルキャッシュに容量上限 (512 MB) と古い順の削除を入れた。キャッシュを読むたびに
  mtime を更新するので、よく見る画像は残る。掃除は起動時と書き込み後に 5 分間隔で 1 回だけ
- `media://?size=thumb` のキャッシュ処理を `thumbnail-cache.ts`、生成経路を `thumbnail-pipeline.ts`
  に切り出し、先読みと本表示が同じ処理を使うようにした
- Release ワークフローを高速化した。`node_modules` (ロックファイルのハッシュをキー) と
  electron-builder のツールをキャッシュし、ヒット時は `npm ci` を省略。`npm run build` が
  typecheck を内包するのに独立ステップでも回していた重複と、`test:unit` による
  lint / typecheck の再実行を外した。実測で 5 分 07 秒 → 3 分 46 秒

## 0.4.0 - 2026-12-03

### 性能

- サムネイル生成 (`sharp`) をサムネイル専用の UtilityProcess (`--thumbnail-worker`) に
  分離した。`ThumbnailService` が遅延起動し、60 秒アイドルで終了する。起動失敗・異常終了・
  応答なし時はメインプロセス内の `sharp` にフォールバックする。起動→最初のサムネイルは
  692 / 806 ms で退行なし
- タグ検索の絞り込みから並べ替えと小文字化を外した (タグ一覧か並び順が変わったときだけ
  計算する)。10,000 タグで 6 文字入力の描画が 103 → 80 ms
- タグ絞り込みの一覧と件数を 1 クエリに統合した (`COUNT(*) OVER ()`)。10,000 枚・3 タグで
  旧 2 往復 70.0 ms → 62.7 ms。`db:getImagesByTags` は `{ images, total }` を返し、
  不要になった `db:getImagesByTagsCount` を削除した
- 拡張子ソートを `GetExtension` UDF から `images.extension` (生成列) + 索引
  `idx_images_extension` に置き換えた。10,000 枚で 22.2 → 0.08 ms。既存ライブラリは
  起動時の `ALTER TABLE` で列が増えるため再構築は不要。索引の分だけ DB が約 1 MB
  (10,000 枚) 増える

### 改善

- タグ付けの進捗に、残り枚数と完了までの目安時間を表示するようにした。実測した
  1 枚 400 ms から計算し、7,433 枚なら「約 50 分」と出る。進捗イベントに
  `phase: 'tagging'` を付け、開始直後からタグ付けとして表示する
- 設定「並列処理数」の説明とラベルを実測に合わせた。推論がボトルネックで、
  同時 1 → 8 でも 14% しか速くならない (2 でほぼ頭打ち)。既定値 2 は 1 より約 1.1 倍速く、
  4 以上との差は小さいので据え置き
- 設定に「サムネイル生成」(高速 / 高画質) を追加した。既定は高速 (OS + アンシャープ)、
  高画質は sharp。設定キーは `thumbnailQuality`
- サムネイル生成で OS のサムネイル (Windows は WIC、macOS は QuickLook) を先に使うようにした。
  sharp の 12.5 ms/枚 → 7.3 ms/枚 (8 並列) になり、cold スクロール中のサムネイルが
  0/28 → 28/28 枚になった。Linux・非対応の形式・失敗時は sharp にフォールバックする

### 計測

- タグ生成を CPU 実行にしたときの ONNX Runtime スレッド数を振った。DML の 405 ms/枚が
  最速で、CPU は既定 435 ms、`intraOpNumThreads` を下げると遅くなる (8 で 564 ms)。
  CPU 側に伸びしろはなかった
- 実在ライブラリ用の計測を追加した (`BENCH_LIBRARY=<パス> npm run bench:real` /
  `bench:real:launch`)。実データ 7,433 枚 (PNG 2〜3.6 MB) でスキャン 265 ms、一覧 0 ms、
  サムネイル生成 36 ms/枚 (並列 10.8 ms)。アプリは起動 → 最初のサムネイル 809 ms、
  表示中の 24 枚が揃うまで 1,074 ms。cold スクロール中は 28 枚が未デコードのまま
- 大量タグの UI 計測を追加した (`npm run bench:tags`)。10,000 タグで起動 → タグ 347 ms、
  検索 6 文字で 103 ms、タグクリック → グリッド 73 ms、スクロール p95 9 ms。
  E2E で観測していた「要素取得に約 3 秒」は再現せず 5 ms だった
- サムネイル生成 (`sharp`) の計測を追加した (`npm run bench:thumb`)。1200x900 PNG で
  15.8 ms/枚、4000x3000 JPEG で 67.0 ms/枚、8 枚並列で 5.8 ms/枚
- グリッドのスクロール計測を追加した (`npm run bench:scroll`)。10,000 枚で p95 10 ms、
  32 ms を超えるフレームはほぼなし
- `media://` の `?size=thumb` の生成処理を `src/main/thumbnail.ts` に切り出し、
  テストと計測が実コードと同じ処理を使うようにした
- 合成ライブラリを使う計測を追加した (`bench/`)。`npm run bench:db` で DB・スキャン・クエリを
  1,000 枚と 10,000 枚で比較し、`npm run bench:launch` で起動から最初のサムネイルまでを測る
- 10,000 枚 (タグ 250,000 件) の実測では、スキャン 134 ms、初回登録 111 ms、
  変更なし同期 164 ms、一覧 1 ページ目 0.1 ms。DB はボトルネックではなかった
- 起動から最初のサムネイル表示は 1.3〜2.2 秒 (2 回計測)。改善候補は `TODO.md` に整理した

## 2026-12-02

### ドキュメント

- ワークスペース共通ルール (`../AGENTS.md`) に合わせ、`AGENTS.md` を規約・検証コマンド・
  現在の状況に整理した。冒頭に上位ルールへの参照を追加
- 実装仕様と開発メモを `docs/` に集約した (`architecture.md`、`performance.md`、
  `pitfalls.md`、`showcase.md`)
- `TODO.md` を未完了のみに整理した。完了済みの起動高速化 Phase 1〜3 は本書へ移した

### テスト

- `tests/db*.test.ts` の除外を解除し、DB・ソート・移行テストを `npm run test:unit` と CI で
  実行するようにした。接続漏れと存在しない `vi.setMock` を修正し、各テストは一時ライブラリを使う

### 修正

- 旧スキーマのライブラリ DB に `file_modified_at` が無い場合、`initSchema` で列を追加してから
  インデックスを作るようにした (旧 DB を開くと `no such column` で失敗していた)

### 監査

- コードベース全体を監査し、不具合・性能・構造・クリーンアップの項目を `TODO.md` に
  優先度付きで記録した

### 不具合修正

- preload に `shell.openExternal` 相当の API を追加し、設定画面の更新リンクと GitHub ボタンが
  動くようにした (存在しない `window.electron.shell` を参照していた)
- `en.json` の欠落キーを補完し、未使用キーを削除した。日本語ハードコードもロケールへ移した
- WD14 ワーカーの起動タイムアウトと失敗時の reject を追加し、ハングを解消した
- ワーカー起動失敗時に元の例外が捨てられ、`WD14 worker is not available` に置き換わる
  問題を修正した（テストで検出）
- サムネイル (`media://...?size=thumb`) が 403 になる問題を修正した。URL のホストは
  小文字化されるため `media://e/...` が DB の `E:\...` と一致していなかった。
  `normalizeMediaFilePath` でドライブレターを復元する
- `requestSingleInstanceLock` と `before-quit` の DB クローズを追加した
- `media://` を DB 登録済みの画像のみに制限した
- ドラッグ用アイコンを固定画像にし、毎回元画像を読み込まないようにした
- `App.tsx` の setState アップデータ内副作用を除去した
- 旧スキーマ DB の `file_modified_at` 列補完を `db/schema.ts` に移した

### 性能

- `prepare` のキャッシュ、`INSERT OR IGNORE` 化、タグ ID のメモ化で DB の N+1 を解消した
- タグ一覧の件数キャッシュを追加し、ページ追加ごとの取得をやめた
- キュー監視のポーリングをワーカープールに置き換え、スキャンのサブディレクトリを並列化した
- サムネイルの書き込みを非同期化し、スライドショーの進捗を CSS アニメーションにした
- Watcher の削除をバルク化し、追加時に `mtime` を記録するようにした

### 構造

- `db.ts` を `db/{connection,schema,statements,queries,sync}.ts` に分割した
- `scan:start` と `syncLibrary` の登録処理を `addFilesInBatches` に共通化した
- レンダラーに型付き IPC クライアント (`lib/ipc.ts`) を追加し、`@ts-ignore` を削減した
- `App.tsx` を `useLibraryData` / `useTagGroups` に分割し、`useIpc` の再初期化を止めた
- `media://` URL、メタデータ取得、シャッフル、入力欄判定を共通化した
- 型を `src/shared/types.ts` に集約し、空ディレクトリを削除した

### テスト・開発環境

- main 側のテストを node 環境で実行するようにし、実行時間を短縮した
- `integrity.test.ts` を `RUN_INTEGRITY=1` の opt-in にした
- 未使用依存 (`jimp`、`lowdb`、`clsx`、`tailwind-merge`、`@types/chokidar`) を削除した
- 本番ビルドの詳細ログを `TAGGEDVIEWER_DEBUG` で切り替えるようにした
- E2E を実ユーザーのライブラリから切り離した。一時ライブラリ (実 PNG とタグをシード) と
  一時 `userData` で起動し、実データを変更しない。3 本とも 6 秒で完了する
- E2E の Electron 起動を `node_modules/.bin/electron.cmd` から実 `electron.exe` に変更した
  (Windows では `.cmd` 指定だと起動待ちが返らず 30 秒でタイムアウトしていた)

## 0.3.0 - 2026-11-13

### パフォーマンス

- 起動高速化 Phase 1: `scan:resume` の非ブロッキング化、`idx_images_date` の追加、
  タグ集計を `LEFT JOIN` + `GROUP BY` に変更
- Phase 2: `scanDirectory` の Dirent 化と `stat` の 32 並行化、同期・削除のバッチ化
- Phase 3: 自動同期の 3 秒遅延、進捗イベントの再取得間引き、スキャン/タグ付けの進捗表示

### 変更

- キュー処理から PNG メタデータのプロンプトタグ抽出を削除した。メタデータはビューアでの
  表示のみになる

### テスト

- DB テストを `tests/` へ移動し、better-sqlite3 のネイティブアドオンによる CI クラッシュを回避した
