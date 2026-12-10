# AGENTS.md

## 上位ルール (ワークスペース共通)

このプロジェクトは `F:\codes\freebuff` 配下にある。作業開始前に `../AGENTS.md`
(ワークスペース共通ルール) を必ず読み、従う。

- ファイルツールがプロジェクト外を読めない場合は、ターミナルで `cat ../AGENTS.md` を実行して読む
- 共通ルールの範囲: 出力言語・原始人モード・ファイル編集の作法・長時間コマンドの待ち方・TDD・履歴と現状の分離・新規プロジェクト手順・共有ナレッジ
- 競合時: ワークスペース共通の規約は共通ルールが優先。プロジェクト固有の実務 (検証コマンド・構成・引き継ぎ) は本文書が優先

## プロジェクト概要

`taggedviewer` はローカル AI (WD14 Tagger / ONNX Runtime) で画像を自動タグ付けする
Electron 製の画像ビューア。画像は外部へ送信しない。ライブラリ (フォルダ) ごとに
`.taggedviewer/taggedviewer.sqlite` を持つ。

- 構成・DB・IPC の全体像: `docs/architecture.md`
- 起動高速化の設計と現状: `docs/performance.md`
- 開発時の落とし穴: `docs/pitfalls.md`
- 紹介ページ用の素材: `docs/showcase.md`

## 検証コマンド

Node は 22 以上を使う (`better-sqlite3` 13 の要求)。CI も 22。

```bash
npm run lint        # ESLint + Prettier (--max-warnings 0)
npm run typecheck   # tsc --noEmit
npm run test:unit   # lint + typecheck + vitest
npm run build       # typecheck + electron-vite build
npm run test:e2e    # lint + typecheck + Playwright (out/ のビルドが必要)
npm run bench:db    # DB・スキャン・クエリの計測 (合成ライブラリ、1,000 / 10,000 枚)
npm run bench:thumb # サムネイル生成 (sharp) の 1 枚あたりと並列時
npm run bench:launch # build + 起動〜最初のサムネイルの計測 (10,000 枚)
npm run bench:scroll # build + グリッドをスクロールしたときのフレーム時間
npm run bench:tags   # build + 10,000 タグでのサイドバー描画・検索・クリック応答
BENCH_LIBRARY=<パス> npm run bench:real         # 実在ライブラリの走査とサムネイル (読むだけ)
BENCH_LIBRARY=<パス> npm run bench:real:launch  # 実在ライブラリをアプリで開いて計測
npm run dist        # build + electron-builder (Windows)
```

- `test:unit` / `test:e2e` は内部で lint と typecheck を実行する。個別に飛ばさない
- 実モデル推論と `out/` を使う `integrity.test.ts` は既定で skip。`RUN_INTEGRITY=1` で有効になる
- 時間のかかるコマンドは親ルール「長時間コマンドの待ち方」に従う (BACKGROUND + ログ)
- E2E は `tests/e2e/fixtures.ts` が作る一時ライブラリと一時 `userData` で起動する。
  実ユーザーのライブラリ・設定は変更しない。Windows の起動には実 `electron.exe` を使う
- CI (`.github/workflows/ci.yml`) は `test` (lint → build → vitest) と `e2e` (Ubuntu + Xvfb で
  `npx playwright test`、Linux は `--no-sandbox`) の 2 ジョブ。警告 1 件でも失敗する

## コード規約

### 命名

- React コンポーネント: PascalCase (`ImageGrid.tsx`)
- フック・ユーティリティ: camelCase (`useIpc.ts`)
- 設定ファイル: kebab-case
- 変数・関数: camelCase、型・インターフェース: PascalCase

### 配置

- `src/main`: Electron メインプロセス (DB、スキャン、IPC、推論ワーカー)
- `src/preload`: contextBridge
- `src/renderer/src`: React UI (`components`、`hooks`、`locales`、`i18n.ts`)

## 開発ルール

- **TDD**: 新機能・不具合修正はテストを先に書く (落ちることを確認してから実装する)。既存テストの
  削除・assert 緩和・skip で通さない。置き場所と実行環境は `docs/architecture.md` の「テストと CI」
  に従う (レンダラーは jsdom、`src/main` と `tests/` は `// @vitest-environment node`、DB テストは
  `os.tmpdir()` のライブラリへ接続してから実行)。外部依存 (ONNX モデル・実ファイル・`out/`) は
  モックするか `RUN_INTEGRITY=1` の opt-in に分離し、E2E は実データを触らない。例外は実機・
  外部サービスでしか確認できない事象だけで、理由を「現在の状況と引き継ぎ」に残す
- **ブランチとマージ**: `main` はいつでもタグを打てる (CI が緑) 状態に保つ。DB スキーマ・IPC
  チャンネル・依存追加・`CHANGELOG.md` に載る変更は `fix/<topic>` / `feat/<topic>` を切って
  PR 経由で入れる。typo・docs・CI の 1 行は `main` 直でよい。PR では `TODO.md` の該当項目を
  `CHANGELOG.md` へ移す。マージは squash で 1 変更 1 コミットに寄せる
- **IPC**: レンダラーからは `src/renderer/src/lib/ipc.ts` の型付きクライアントを経由する。
  チャンネルを増やすときは `src/main/ipc/*` (ドメイン別) と `lib/ipc.ts` の両方に追加し、
  `src/preload/ipc-channels.ts` の許可リストにも足す (preload は `sandbox: true` で、一覧外の
  チャンネルは拒否する)。一覧は main のハンドラと `ipc-channels.test.ts` で一致させている。
  一覧は `docs/architecture.md`。ハンドラ登録は `setupIPC` で 1 回だけ行う
- **DB**: スキーマ変更は `src/main/db/schema.ts` の `MIGRATIONS` に連番で足す。既存ライブラリを
  壊さない (`CREATE IF NOT EXISTS` と後方互換を保ち、適用済みのマイグレーションは書き換えない)。
  適用位置は `PRAGMA user_version` が持ち、アプリより新しいバージョンの DB は触らない。
  クエリは `db/queries/*` にドメイン別で
  置き (`queries.ts` は再 export)、タグを書き換えたら `invalidateTagsCache()` を呼ぶ。
  接続とステートメントは `SqliteDatabase` / `SqliteStatement` を使い、`get` / `all` は
  `unknown` を返すので、行の形は呼び出し側で確かめる
- **i18n**: ユーザー向け文字列は `react-i18next` 経由。`src/renderer/src/locales/ja.json` と
  `en.json` の両方にキーを追加する
- **Effect 内の非同期処理**: `useEffect` 内は自己実行非同期関数か、依存を明示したコールバックで書く
- **ネイティブモジュール**: `better-sqlite3` / `sharp` / `onnxruntime-node` は Vite の external と
  `electron-builder.yml` の `asarUnpack` の両方に登録が必要 (`docs/pitfalls.md`)

## 現在の状況と引き継ぎ

最終更新: 2026-12-10

- `package.json` のバージョンは 1.0.1。2026-12-10 に GitHub Releases へ `v1.0.1` を公開した
  (インストーラ 126 MB。同日、Store には 1.0.1.0 を申請し `runFullTrust` の承認待ち)。
  それ以前の配布物は 0.4.0 (2026-12-03、タグ `v0.4.0`、PR #7 で `main` にマージ済み)。
  Antigravity から
  `F:\codes\freebuff\taggedviewer` へ移設済み。`origin` と配布先は `rshkkngtm08/taggedviewer`
  (GitHub Releases に `v0.4.0` を公開済み)
- 動くもの: ライブラリ選択・切替、スキャン (Dirent + 並行 stat)、WD14 タグ付け (UtilityProcess)、
  タグ検索 (AND / OR / NOT)、タグ管理 (統合・改名)、スマートフォルダ、タググループ、
  お気に入り・非表示、Lightbox、スライドショー、複数選択と一括操作 (タグ・コピー / 移動)、
  自動同期 (chokidar)、手動同期・再構築、PNG メタデータ検索、更新通知、i18n (ja/en)
- 起動高速化 Phase 1〜3 は実装済み (`docs/performance.md`)。実測値も同書に記録済み
  (実データ 7,433 枚でアプリ起動 → 最初のサムネイル 809 ms、10,000 タグで起動 → タグ 347 ms)
- DB テスト (`tests/db*.test.ts`) は `npm run test:unit` と CI の対象。各テストは
  `os.tmpdir()` のライブラリへ接続してから実行する (`docs/pitfalls.md`)
- 2026-12-02 の監査項目は実装済み: preload の `shell` 公開、i18n キー補完、`media://` の許可制、
  単一インスタンス化、DB 分割とステートメントキャッシュ、N+1 解消、スキャン並列化、IPC 型付き
  クライアント、App のフック分割、自動アップデート (`app:downloadUpdate` / `app:installUpdate`)
- 0.4.0: サムネイル生成を OS (WIC / QuickLook) + アンシャープに変更 (sharp の 1.7 倍速、設定
  `thumbnailQuality` = `fast` / `high`、既定 `fast`)。タグ付け進捗に残り時間の目安を表示する
- 残り: `TODO.md` 参照。v0.4.0 のインストールと起動は実機で確認済み。更新通知の検知・適用は
  未確認。本番ビルドでは main / worker の詳細ログを止める (`TAGGEDVIEWER_DEBUG=1` で有効)
- Microsoft Store 版の提出情報と `runFullTrust` の申請理由は `docs/store.md`。
  `electron-builder.yml` の `appx` (Partner Center の identity を直書き。
  `${env.X}` のマクロは効かない) と `npm run dist:store` で `.appx` を作る。Store が再署名する
  ので証明書は要らない。設定は `tests/packaging.test.ts` で固定している。MSIX 版では自動更新を
  使わない (`src/main/distribution.ts`、`process.windowsStore` で判定)。MSIX は Major が 0 に
  できないため、バージョンは 1.0.1 にしてある (`tests/packaging.test.ts` で固定)
- 性能の計測基盤は `bench/`、実測値と分析は `docs/performance.md`。DB・スキャンは 10,000 枚で
  十分速く、タグ生成は DML の ConvNeXt v2 が最速 (401〜430 ms/枚、代替モデル・CPU スレッド調整に
  伸びしろなし)。**性能の持ち越しはない**ので、次の一手は `TODO.md`。Electron → ネイティブ化は
  見送り (シェル由来は 0.3〜0.4 秒だけで、支配的は画像デコード)
- 0.4.0 のあと (未リリース): サムネイル先読み + キャッシュ上限 512 MB、プロンプト全文検索
  (FTS5、タグ絞り込みとの併用を含む)、複数選択と一括操作、タグ管理 (統合・改名・
  AND/OR/NOT・スマートフォルダ)、スライドショー UI の改善 (位置表示・先読み・設定の保持)。
  2026-12-05 の監査 P1 も修正 (スキャン中断、mtime 更新、ランダム順、メタデータ、推論失敗・
  タイムアウト・二重ロード・DL の `.part`、キュー停止、スマートフォルダの追従と上書き確認)。
  同じ日に性能のホットパスも改善 (`media://` の許可キャッシュ、サムネイルのキーに mtime、
  一時ファイル → rename、同時生成の集約、未処理のバッチ取得、サイドバーの `useMemo`、
  スキャンの stat リミッタ、タググループの 1 クエリ化、メタデータの部分読み、一覧と件数の
  1 往復化、プロンプト索引の非 PNG スキップと進捗間引き、未索引の ID カーソル、
  タググループモーダルの仮想化、コピー / 移動の並列化と進捗・中止)。性能の TODO は空
- 2026-12-05 (未リリース) の整理: 名前順をファイル名基準にし、スライドショーのランダム履歴を
  追加読み込みで保つ。未使用 IPC を削除して CI を `npm ci` 化 (#9〜#10)。`db/queries.ts` と
  `ipc.ts` を `db/queries/*` / `ipc/*` に分割 (#11)。型チェックを `tests/` と `bench/` まで
  拡大 (#12)。E2E の `lib:switch` 呼び出しを `lib:open` に修正
- 2026-12-06 (未リリース): スキーマを `PRAGMA user_version` の連番マイグレーションにした
  (`MIGRATIONS`)。旧 DB は起動時に移行し、アプリより新しい DB には触らない。推論ワーカー
  (`wd14.ts` / `worker-app.ts`)、メタデータ、レンダラーの IPC 境界からも `any` を外し、
  ワーカーや IPC で届く値は `unknown` として検証する。`scan:start` は開いているライブラリの
  内側のパスだけを受け付ける。preload は許可リストのチャンネルだけを中継し、ウィンドウは
  `sandbox: true`、CSP の `img-src` は `'self' data: media: blob:` に限る。一覧のセルは実
  `button` (アクセシブル名はファイル名、複数選択中は `aria-pressed`)、Lightbox のタグは
  タグ名とお気に入りを別々の `button` にした。実モデル推論の `integrity.test.ts` は
  `Integrity` workflow (週次 + 手動、windows-2022) で回す。DB 層は `SqliteDatabase` / `SqliteStatement`
  (`run` / `get` / `all` は `unknown` を返す) に、サムネイルのワーカーと `process-errors` も
  `unknown` の検証に揃えた。タグ・お気に入りのエクスポート / インポート (設定の「ライブラリ」、
  `db:exportTags` / `db:importTags`、形式は `src/main/tag-backup.ts`) を追加した。E2E は CI の
  `e2e` ジョブ (Ubuntu + Xvfb) で走り、`RUN_INTEGRITY=1` のテストは `Integrity` workflow で
  週次に回す。実際の CI でモデルのダウンロード・CPU 推論・タグ取得まで通ることを確認済み
  (GPU が無い環境では `src/main/inference-session.ts` が CPU でセッションを作り直す)。
  機能と保守性の TODO は空。残りは `TODO.md` の配布 (F) と計測
- 2026-12-07〜08 (1.0.1 として準備中): 新規・更新で登録した画像のサムネイルを登録直後に
  先読みする (`warmImportedThumbnails`、同時 3 枚、キャッシュが上限の 80% なら見送り、
  ライブラリ切替で打ち切り)。サムネイルのキャッシュキーに画質設定 (`fast` / `high`) を足した。
  オンデマンド表示と先読みの生成中マップを 1 本にまとめ、同じ画像を二重に作らないようにした。
  実ライブラリ 120 枚での A/B は `docs/performance.md`、計測は `bench/import-warm.spec.ts`
- 2026-12-09: 配布サイズを削減した (NSIS 189 → 126 MB、展開後 1,048 → 397 MB、asar 399 →
  4.6 MB)。テスト用モデルキャッシュと Windows x64 以外のネイティブバイナリを除外し、locales を
  ja/en に、レンダラー依存を `devDependencies` へ。モデルの fp16 / int8 化は見送り
  (実ファイルだけ半減で CPU は +11%、メモリ不変。`docs/performance.md`)。Tauri / .NET は `TODO.md`。
  パッケージ済みの NSIS 版 1.0.1 は実機にインストールし、起動とタグ付けまで確認済み (2026-12-10)
- 見送り / 後回し: WD14 タグの日本語表示は見送り (辞書の同梱とメンテの手間に見合わない)。
  E (重複・類似画像) は後回し (現状求められていない)
- E2E は 5 本 (画像読込・手動同期・お気に入り・起動引数 2) が約 10 秒で通る。実データは触らない。
  CI の `e2e` ジョブ (Ubuntu + Xvfb) でも走る。DB・スキャン・IPC を変更したら
  `npm run test:unit` と E2E の両方を確認する
- 触るときの注意: ライブラリ DB はユーザーデータ。`clear` / `rescan` 系の破壊範囲を確認する。
  Electron は CVE 対応で更新されているため、勝手にバージョンを下げない
