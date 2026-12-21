# AGENTS.md

## 上位ルール (ワークスペース共通)

このプロジェクトは `F:\codes\freebuff` 配下にある。作業開始前に `../AGENTS.md`
(ワークスペース共通ルール) を必ず読み、従う。

- ファイルツールがプロジェクト外を読めない場合は、ターミナルで `cat ../AGENTS.md` を実行して読む
- 共通ルールの範囲: 出力言語・原始人モード・ファイル編集の作法・長時間コマンドの待ち方・TDD・履歴と現状の分離・新規プロジェクト手順・共有ナレッジ
- 競合時: ワークスペース共通の規約は共通ルールが優先。プロジェクト固有の実務 (検証コマンド・構成・引き継ぎ) は本文書が優先

## プロジェクト概要

`taggedviewer` はローカル AI (WD14 Tagger / ONNX Runtime) で画像を自動タグ付けする
画像ビューア。画像は外部へ送信しない。ライブラリ (フォルダ) ごとに
`.taggedviewer/taggedviewer.sqlite` を持つ。

- シェルは Tauri 2 (Rust)、UI は React (既存の `src/renderer/src`)。
  Rust 実装は `poc/tauri/` にある (v2.0.0 として `main` にマージ済み。本体構成への移動と
  Electron 実装の撤去は別ブランチで行う)
- 構成・DB・IPC の全体像: `docs/architecture.md`
- Tauri 版のビルド・開発・テスト・実測: `poc/tauri/README.md`
- 未完了の作業 (移行計画): `TODO.md` の「Rust/Tauri化」
- あなたの判断・実機作業: `OWNER_TASKS.md` (残りは Store 提出・リリース CI・実機確認)
- 開発時の落とし穴: `docs/pitfalls.md`
- 紹介ページ用の素材: `docs/showcase.md`

## 検証コマンド

```bash
# Tauri (Rust) — 本体
cd poc/tauri/src-tauri && cargo test          # 単体テスト (画面・実データ不要)
cd poc/tauri/src-tauri && cargo build --release   # リリース exe
./node_modules/.bin/vite build --config poc/tauri/ui/vite.config.ts  # フロント
node poc/tauri/tests/e2e.cjs                 # E2E (要 cargo build --release、CDP 9223)

# 共有レンダラー (Electron 版の既存テスト。移行完了まで残す)
npm run lint        # ESLint + Prettier (--max-warnings 0)
npm run typecheck   # tsc --noEmit
npm run test:unit   # lint + typecheck + vitest
```

- 時間のかかるコマンドは親ルール「長時間コマンドの待ち方」に従う (BACKGROUND + ログ)
- `cargo tauri dev -- -- --library <ライブラリ>` で開発起動 (フロントはビルド済み `ui/dist` を読む)
- E2E は OS の一時フォルダにライブラリと userData を作り、モデル無しで exe を起動する。
  実ユーザーのライブラリ・設定は変更しない。実モデルは `E2E_REAL_MODEL=1` のときだけ使い、
  全画像のタグ付けまで確認する (要 `test_models/` のモデルと `tags.csv`)
- MSIX は `pwsh -NoProfile -File poc/tauri/tools/package-msix.ps1` で作る (Windows SDK 必要)
- Electron 版のビルド (`npm run build` / `npm run dist`) と CI は移行完了まで残っている

## コード規約

### 命名

- React コンポーネント: PascalCase (`ImageGrid.tsx`)
- フック・ユーティリティ: camelCase (`useIpc.ts`)
- Rust: snake_case (`db.rs` / `scan.rs`)、コメントは日本語
- 設定ファイル: kebab-case

### 配置

- `poc/tauri/src-tauri`: Rust 側 (`main` / `db` / `infer` / `scan` / `thumb` / `media` / `prompt` / `watch` / `ipc` / `state`)
- `poc/tauri/ui`: Vite 設定、エントリ、`shim.ts` (Electron IPC の橋渡し)、`media.ts`
- `src/renderer/src`: React UI (`components`、`hooks`、`locales`、`i18n.ts`) — Rust 版もそのまま使う
- `src/main` / `src/preload`: Electron 版の実装 (移行完了まで残す)

## 開発ルール

- **TDD**: 新機能・不具合修正はテストを先に書く (落ちることを確認してから実装する)。既存テストの
  削除・assert 緩和・skip で通さない。Rust の DB 関数は `*_db(db: &mut DbState, ...)` に分けて
  メモリ内 SQLite でテストする。外部依存 (ONNX モデル・ネットワーク・実ファイル) はモックするか
  opt-in に分離する。E2E は実データを触らない
- **ブランチとマージ**: `main` はいつでもタグを打てる状態に保つ。今回の移行は
  `feat/tauri-migration` で行う。マージは squash で 1 変更 1 コミットに寄せる
- **IPC**: チャンネルは Electron 版と同じ (`src/preload/ipc-channels.ts`)。レンダラーは
  `src/renderer/src/lib/ipc.ts` 経由で呼び、Rust 側は `ipc.rs` の `ipc_invoke` → `dispatch` で
  受ける。知らないチャンネルはエラーを返す。増やすときは `ipc-channels.ts` と `lib/ipc.ts`、
  `ipc.rs`、E2E を揃える。DB 系のハンドラは `AppState::new_for_test` (app = None) で
  `dispatch` を直接呼ぶ単体テストを書く
- **DB**: スキーマは `src/main/db/schema.ts` のバージョン 1 と同じ。既存ライブラリを壊さない
  (`CREATE IF NOT EXISTS`、`user_version` が新しい DB には触らない)。スキーマ変更は
  Electron 版の `MIGRATIONS` と Rust の `init_schema` の両方を連番で揃える
- **i18n**: ユーザー向け文字列は `react-i18next` 経由。`locales/ja.json` と `en.json` の両方に
  キーを追加する
- **ログ**: `crate::dlog!` を使う (開発時と `TAGGEDVIEWER_DEBUG=1` のときだけ stderr に出る)
- **セキュリティ**: レンダラーは `tauri.conf.json` の CSP で制限する。`media` プロトコルは DB に
  登録済みのパスだけ返す。ウィンドウに検証用のリモートデバッグポートを入れない

## 現在の状況と引き継ぎ

最終更新: 2026-12-21

- Electron 版を Tauri 2 (Rust) に置き換えた v2.0.0 を `main` にマージした (2026-12-21)。
  Rust 実装は `poc/tauri/` にあり、Electron 実装 (`src/main` など) も載っている。動く範囲は
  ライブラリを開く・走査/同期・並列タグ付け・モデル DL・サムネイル (256px の枠に収める・high・
  512MB LRU)・タグ/グループ/スマートフォルダ・プロンプト FTS 検索・ファイル監視・メタデータ・
  タグ入出力・コピー/移動・Explorer ドラッグ・外部リンク・自動更新・単一インスタンス・
  終了時 DB クローズ・Electron 版データの移行
- 次にやる: `poc/tauri` の本体構成への移動と Electron 実装の撤去 (別ブランチ)
- リリースの残り (オーナー判断): MSIX の Store 提出、`v2.0.0` タグの push で公開
  (2026-12-21 に `main` で `workflow_dispatch` を実行し成功。NSIS と MSIX の artifact を確認済み。
  手動実行では Release を作らず、`latest.json` はタグ実行のときだけ)、
  自動更新の実機確認と性能再計測。実機受け入れ試験は 2026-12-19 に OK。
  コード署名は費用をかけない方針で見送り (NSIS 版は SmartScreen 警告あり)。
  fp16 モデルは GitHub Releases の事前リリース `models-wd14-v1` に置き、初回取得で fp16 を先に
  試して失敗時は fp32 にフォールバックする。手順と詳細は `OWNER_TASKS.md` と `TODO.md`
- 構図: `poc/tauri/` に Rust とフロントのビルド設定、`src/renderer/src` は共有。
  Electron 版の `src/main` は移行完了まで残す
- テスト: `cargo test` 40 件、`cargo clippy --all-targets -- -D warnings`、E2E
  (`node poc/tauri/tests/e2e.cjs`) 44 項目。実モデルは `E2E_REAL_MODEL=1` で 2 項目追加。
  MSIX は `pwsh -NoProfile -File poc/tauri/tools/package-msix.ps1`。CI は `.github/workflows/tauri.yml`
  (2026-12-21 に main への push で成功)
- 実測: 現行の NSIS インストーラ (署名付き) は 17.8 MiB (18,691,266 bytes)。PoC 時点の計測は
  インストーラ 16.5 MiB、起動→最初のサムネイル 617 ms、fp16 推論 31〜41 ms/枚。
  詳細は `poc/tauri/README.md`。並列化後の性能・メモリ再計測は実機確認と合わせて実施
- 触るときの注意: ライブラリ DB はユーザーデータ。`db:clear` / `lib:rescan` の範囲を確認する。
  開発用の `--remote-debugging-port` はリリースの exe に入れない (E2E は環境変数で付ける)
