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
- CI (`.github/workflows/ci.yml`) は lint → build → `npm run test` の順。警告 1 件でも失敗する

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

- **TDD**: 新機能・不具合修正はテストを先に書く。既存テストの削除・assert 緩和・skip で通さない
- **IPC**: レンダラーからは `src/renderer/src/lib/ipc.ts` の型付きクライアントを経由する。
  チャンネルを増やすときは `src/main/ipc.ts` と `lib/ipc.ts` の両方に追加する。
  一覧は `docs/architecture.md`。ハンドラ登録は `setupIPC` で 1 回だけ行う
- **DB**: スキーマ変更は `src/main/db/schema.ts` の `initSchema` に追加する。既存ライブラリを
  壊さない (`CREATE IF NOT EXISTS` と後方互換を保つ)。クエリは `db/queries.ts` に置き、
  タグを書き換えたら `invalidateTagsCache()` を呼ぶ
- **i18n**: ユーザー向け文字列は `react-i18next` 経由。`src/renderer/src/locales/ja.json` と
  `en.json` の両方にキーを追加する
- **Effect 内の非同期処理**: `useEffect` 内は自己実行非同期関数か、依存を明示したコールバックで書く
- **ネイティブモジュール**: `better-sqlite3` / `sharp` / `onnxruntime-node` は Vite の external と
  `electron-builder.yml` の `asarUnpack` の両方に登録が必要 (`docs/pitfalls.md`)

## 現在の状況と引き継ぎ

最終更新: 2026-12-02

- バージョン 0.3.0 (2026-11-13、タグ `v0.3.0`)。Antigravity から
  `F:\codes\freebuff\taggedviewer` へ移設済み
- 動くもの: ライブラリ選択・切替、スキャン (Dirent + 並行 stat)、WD14 タグ付け (UtilityProcess)、
  タグ AND 検索、タググループ、お気に入り・非表示、Lightbox、スライドショー、自動同期
  (chokidar)、手動同期・再構築、PNG メタデータ表示、更新通知、i18n (ja/en)
- 起動高速化 Phase 1〜3 は実装済み (`docs/performance.md`)。実測値は未記録
- DB テスト (`tests/db*.test.ts`) は `npm run test:unit` と CI の対象。各テストは
  `os.tmpdir()` のライブラリへ接続してから実行する (`docs/pitfalls.md`)
- 2026-12-02 の監査で挙げた項目は実装済み: preload の `shell` 公開、i18n キー補完、
  `media://` の許可制、単一インスタンス化、DB モジュール分割とステートメントキャッシュ、
  `db.ts` の N+1 解消、スキャンの並列化、IPC 型付きクライアント、App のフック分割、
  自動アップデートのダウンロード・適用 (`app:downloadUpdate` / `app:installUpdate`)
- 残り: `TODO.md` 参照。自動アップデートはパッケージ版での実機確認が必要
- 本番ビルドでは main / worker の詳細ログを止める。`TAGGEDVIEWER_DEBUG=1` で有効
- 次の一手: `TODO.md` の「パフォーマンス」節。計測基盤は `bench/` にあり、実測値は
  `docs/performance.md`。DB・スキャンは 10,000 枚で十分速く、残りは UI 側 (スクロールと
  サムネイル生成)。拡張子ソートは `images.extension` (生成列) + 索引、タグ絞り込みの
  総件数は一覧クエリの `total` に同梱済み。DB・スキャン変更時は `npm run test:unit` と
  E2E の両方を確認する
- E2E は 3 本 (画像読込・手動同期・お気に入り) が約 6 秒で通る。実データは触らない
- 触るときの注意: ライブラリ DB はユーザーデータ。`clear` / `rescan` 系の破壊範囲を確認する。
  Electron は CVE 対応で更新されているため、勝手にバージョンを下げない
