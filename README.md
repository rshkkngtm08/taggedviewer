# 🖼️ TaggedViewer

> **ローカル AI の力で、大量の画像・AI イラストを一瞬で自動タグ付け＆スマート整理。**
> 完全ローカル完結型のスマート画像ビューア。

---

## 🌟 TaggedViewer とは？

**「ローカルフォルダに溜まった AI 画像やイラスト、探すのに苦労していませんか？」**

`TaggedViewer` は、Hugging Face の **WD14 Tagger (ONNX Runtime)** を内蔵し、外部サーバーに画像を一切送信することなく、完全ローカルで高速に画像を全自動解析・タグ付けするデスクトップアプリです。
シェルは **Tauri 2 (Rust)**、UI は React で作ります。

---

## ✨ 主な特徴

### 1. 🤖 完全ローカル AI 自動タグ付け (WD14 Tagger)

- **プライバシー完全重視**: 外部 API やクラウドを使わず、PC ローカル上で ONNX Runtime (WD14 Tagger / ConvNeXt) を実行。
- **DirectML 対応**: GPU があれば DirectML (fp16 モデル優先)、無ければ CPU にフォールバックする。

### 2. 📝 AI 生成プロンプトの自動抽出 (PNG Info)

- WebUI や ComfyUI、NovelAI などで生成された PNG 画像から、プロンプト、ネガティブプロンプト、モデル名、Seed 値などのメタデータを瞬時に読み取って表示する。

### 3. 🔍 超高速タグ検索 ＆ タググループ

- アニメ特徴・ポーズ・背景など、お好みのタグをまとめた**「カスタムタググループ」**を作成可能。
- お気に入りタグのピン留め、非表示タグのフィルタリング、高速な AND / OR / NOT 検索に対応。
- WebUI / ComfyUI の**生成プロンプトも全文検索**できます (FTS5、A1111・ComfyUI・NovelAI のメタデータ)。タグ条件との併用も可能。
- **複数選択で一括タグ付け・タグ削除**、未タグに戻して付け直しもまとめて実行。

### 4. 🎬 ダイナミック Lightbox ＆ スライドショー

- **ノイズレス UI**: 閲覧を邪魔しない洗練されたダイナミック操作パネル。
- **スライドショー機能**: 表示順 (通常/ランダム) や切替間隔を指定して、コレクションを快適に観賞。

### 5. ⚡ ローカルファースト ＆ エクスプローラー連携

- 低遅延なデータベース設計により、数万枚スケールのコレクションもサクサク快適に動作。
- アプリ内から即座に OS のエクスプローラーでファイル位置を開くことが可能。
- ファイル監視による自動同期 (追加・差し替え・削除・サブフォルダ)。

---

## 🚀 インストール ＆ 実行

### 動作環境

- **OS**: Windows 10/11 (WebView2 Runtime が必要。Windows 11 は標準で入っている)
- **ビルド時**: Rust (MSVC)、Node.js 22.12 以上 (フロントのビルドのみ)、Tauri CLI (`cargo install tauri-cli --version 2.13.1 --locked`)

### 開発ビルド

```bash
# 依存関係のインストール
npm install

# フロント (共有 React レンダラー) をビルド
npm run build:ui

# Tauri 開発モードで起動 (Rust の変更は自動で再ビルド)
cd src-tauri && cargo tauri dev -- -- --library <ライブラリ>
```

詳細 (モデルの置き場所・環境変数・実測) は [docs/tauri.md](docs/tauri.md)。

### リリースビルド (Windows インストーラ)

```bash
npm run build:ui
cd src-tauri && cargo build --release
# resources はディレクトリごとバンドルされる。DirectML.dll を先にコピーしないとインストーラに入らない
cp -L target/release/DirectML.dll resources/DirectML.dll
# 自動更新用の署名鍵 (リポジトリ外の temp/taggedviewer-updater.key など)
TAURI_SIGNING_PRIVATE_KEY="$PWD/../temp/taggedviewer-updater.key" \
  cargo tauri build --bundles nsis
# Microsoft Store 提出用の MSIX (Windows SDK 必要。リポジトリ直下から実行)
cd .. && pwsh -NoProfile -File tools/package-msix.ps1
```

`src-tauri/target/release/bundle/nsis/TaggedViewer_2.0.0_x64-setup.exe` (署名 `.sig` 付き) と
`src-tauri/target/release/bundle/msix/TaggedViewer_2.0.0.0_x64.msix` ができる。
署名鍵が無いときは `createUpdaterArtifacts` を切るか、鍵を用意してからビルドする。
公開はタグ `v<版>` の push で行い、Release の作成と `latest.json` の更新は Release ワークフローが
行う。手順は [docs/tauri.md](docs/tauri.md) の「リリース手順」、Store の提出は
[docs/store.md](docs/store.md) を参照。

### 起動

```bash
TAGGEDVIEWER_POC_MODELS=test_models \
  src-tauri/target/release/taggedviewer.exe --library <ライブラリ>
```

モデルは `TAGGEDVIEWER_POC_MODELS` → `<userData>/models` → カレントディレクトリ配下の `out/test-user-data/models` / `test_models` の順に探す。
初回は GitHub Releases の fp16 モデル (約 185 MB) を先に取得し、失敗時は Hugging Face の fp32 モデル (約 370 MB) へフォールバックする。`selected_tags.csv` は Hugging Face から取得する。

---

## 🛠️ 技術スタック

| レイヤー                  | 使用技術 / ライブラリ                                      |
| :------------------------ | :--------------------------------------------------------- |
| **Frontend**              | React, Tailwind CSS, Lucide Icons, react-i18next           |
| **Desktop Shell**         | Tauri 2 (Rust)、WebView2、Vite                             |
| **AI / Machine Learning** | ONNX Runtime 1.31 (`ort` crate、DirectML / CPU)、WD14 ConvNeXt |
| **Database / Metadata**   | SQLite (`rusqlite` bundled、FTS5)                          |
| **Image Processing**      | Windows Shell サムネイル API + アンシャープ、`image` クレート |
| **ファイル監視**          | `notify-debouncer-full`                                    |

---

## 📚 ドキュメント

- 使い方マニュアル (GitHub Pages): https://rshkkngtm08.github.io/taggedviewer/
- 構成・DB・IPC: [docs/architecture.md](docs/architecture.md)
- ビルド・開発・テスト・実測: [docs/tauri.md](docs/tauri.md)
- 開発時の落とし穴: [docs/pitfalls.md](docs/pitfalls.md)
- Microsoft Store への提出: [docs/store.md](docs/store.md)
- 変更履歴: [CHANGELOG.md](CHANGELOG.md)
- 未完了の作業: [TODO.md](TODO.md)
- リリース前のオーナー作業: [OWNER_TASKS.md](OWNER_TASKS.md)
- 紹介ページ用の素材: [docs/showcase.md](docs/showcase.md)

---

## 🧪 テスト

```bash
# Rust 単体テスト (プロンプト抽出・FTS・監視差分・サムネイル)
cd src-tauri && cargo test

# E2E テスト (先に cargo build --release で exe を作る)
node tests/e2e.cjs
# 実モデル (test_models/ にモデルと tags.csv があるとき)
E2E_REAL_MODEL=1 node tests/e2e.cjs

# 共有レンダラーと IPC チャンネル定義のテスト (lint / typecheck / vitest)
npm run test:unit
```

---

## 📄 ライセンス

MIT License。全文は [LICENSE](LICENSE) にあります。

## 🔒 プライバシーポリシー

画像もタグも外部へ送信しません。通信はモデルのダウンロード (GitHub Releases と Hugging Face) と
更新の確認 (GitHub、Microsoft Store 版では行わない) だけです。詳細は
[プライバシーポリシー](https://github.com/rshkkngtm08/taggedviewer/blob/main/docs/privacy-policy.md)
にあります。
