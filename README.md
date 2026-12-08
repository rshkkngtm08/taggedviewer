# 🖼️ TaggedViewer

> **ローカルAIの力で、大量の画像・AIイラストを一瞬で自動タグ付け＆スマート整理。**  
> 完全ローカル完結型・超高速な Electron ベースのスマート画像ビューア。

---

## 🌟 TaggedViewer とは？

**「ローカルフォルダに溜まったAI画像やイラスト、探すのに苦労していませんか？」**

`TaggedViewer` は、Hugging Face の **WD14 Tagger (ONNX Runtime)** を内蔵し、外部サーバーに画像を一切送信することなく、完全ローカルで高速に画像を全自動解析・タグ付けする次世代の画像管理アプリケーションです。

---

## ✨ 5つの主な特徴

### 1. 🤖 完全ローカル AI 自動タグ付け (WD14 Tagger)

- **プライバシー完全重視**: 外部 API やクラウドを使わず、PC ローカル上で ONNX Runtime (WD14 Tagger / ConvNeXt) を実行。
- **並列処理数の調整**: ご使用の PC スペックに合わせて、推論ワーカーへ同時に投入する処理数を調整（省電力〜高速スキャン）。

### 2. 📝 AI 生成プロンプトの自動抽出 (PNG Info)

- WebUI や ComfyUI などで生成された PNG 画像から、プロンプト、ネガティブプロンプト、Seed 値などのメタデータを瞬時に読み取って表示。

### 3. 🔍 超高速タグ検索 ＆ タググループ

- アニメ特徴・ポーズ・背景など、お好みのタグをまとめた**「カスタムタググループ」**を作成可能。
- お気に入りタグのピン留め、非表示タグのフィルタリング、高速な AND / OR / NOT 検索に対応。
- WebUI / ComfyUI の**生成プロンプトも全文検索**できます（A1111・ComfyUI・NovelAI のメタデータ）。
- **複数選択で一括タグ付け・タグ削除**、未タグに戻して付け直しもまとめて実行。

### 4. 🎬 ダイナミック Lightbox ＆ スライドショー

- **ノイズレス UI**: 閲覧を邪魔しない洗練されたダイナミック操作パネル。
- **スライドショー機能**: 表示順（通常/ランダム）や切替間隔を指定して、コレクションを快適に観賞。

### 5. ⚡ ローカルファースト ＆ エクスプローラー連携

- 低遅延なデータベース設計により、数万枚スケールのコレクションもサクサク快適に動作。
- アプリ内から即座に OS のエクスプローラーでファイル位置を開くことが可能。

---

## 🚀 インストール ＆ 実行

### 動作環境

- **OS**: Windows 10/11
- **Node.js**: 22 以降 (better-sqlite3 13 が Node 22 以上を要求する。CI も 22)

### 配布版 (Windows)

[GitHub Releases](https://github.com/rshkkngtm08/taggedviewer/releases/latest) から
`TaggedViewer-Setup-<version>.exe` を取得してインストールする。パッケージ版は起動時に
新しい版を確認し、あればウィンドウ上部に通知を出す (ダウンロードと再起動もそこから)。

### 開発モードの起動

```bash
# リポジトリのクローン
git clone https://github.com/rshkkngtm08/taggedviewer.git
cd taggedviewer

# 依存関係のインストール
npm install

# 開発サーバー & Electron の起動
npm run dev
```

### 本番ビルド (Windows Executable)

```bash
npm run dist
```

`dist/` ディレクトリに実行可能ファイル (.exe) が出力されます。

### Microsoft Store 版のパッケージ

```bash
npm run dist:store
```

`dist/` に署名なしの `.appx` が出力されます (Microsoft Store が提出時に再署名します)。
インストールと更新は Store が行い、アプリ内の自動更新は動きません。

---

## 🛠️ 技術スタック

| レイヤー                  | 使用技術 / ライブラリ                            |
| :------------------------ | :----------------------------------------------- |
| **Frontend**              | React, Tailwind CSS, Lucide Icons, react-i18next |
| **Desktop Shell**         | Electron, Vite, electron-vite                    |
| **AI / Machine Learning** | ONNX Runtime (WD14 Tagger / ConvNeXt Model)      |
| **Database / Metadata**   | SQLite (better-sqlite3)                          |
| **Image Processing**      | OS のサムネイル (WIC / QuickLook)、sharp (高品質設定) |

---

## 📚 ドキュメント

- 使い方マニュアル (GitHub Pages): https://rshkkngtm08.github.io/taggedviewer/
- 構成・DB・IPC: [docs/architecture.md](docs/architecture.md)
- 起動高速化の仕様: [docs/performance.md](docs/performance.md)
- 開発時の落とし穴: [docs/pitfalls.md](docs/pitfalls.md)
- 変更履歴: [CHANGELOG.md](CHANGELOG.md)
- 未完了の作業: [TODO.md](TODO.md)
- 紹介ページ用の素材: [docs/showcase.md](docs/showcase.md)

---

## 🧪 テスト ＆ Lint

```bash
# ESLint & Prettier チェック
npm run lint

# 単体テスト (Vitest)
npm run test:unit

# E2Eテスト (Playwright)
npm run test:e2e

# パフォーマンス計測 (合成ライブラリ、実データは使わない)
npm run bench:db
npm run bench:thumb
npm run bench:launch
npm run bench:scroll
npm run bench:tags

# 実在のライブラリで測る (パスは読み取りのみ / アプリ計測は DB を作る)
BENCH_LIBRARY=<パス> npm run bench:real
BENCH_LIBRARY=<パス> npm run bench:real:launch
```

---

## 📄 ライセンス

MIT License。全文は [LICENSE](LICENSE) にあります。

## 🔒 プライバシーポリシー

画像もタグも外部へ送信しません。通信はモデルのダウンロード (Hugging Face) と更新の確認
(GitHub、Microsoft Store 版では行わない) だけです。詳細は
[プライバシーポリシー](https://github.com/rshkkngtm08/taggedviewer/blob/main/docs/privacy-policy.md)
にあります。
