# TaggedViewer 紹介Webページ コンテンツ ＆ Devin実装指示書

このドキュメントは、GitHub リポジトリ `https://github.com/rshkkngtm08/taggedviewer` の紹介ページにおいて **TaggedViewer** の魅力的な紹介ページ（ランディングページ）を作成・統合するための素材とコンポーネント仕様書です。アプリ本体のコードではなく、外部サイト向けの素材として扱います。

---

## 🎯 ページのコンセプト

- **「ローカルAIで大量の画像・AIイラストが一瞬で分類される快感」** を伝える。
- ユーザーに「使ってみたい！試してみたい！」と思わせる直感的かつ洗練されたデザイン（ダークモード基調、ネオン/グラデーションアクセント）。
- クラウド不要・完全ローカル・爆速動作という強力なメリットを強調。

---

## 📝 キャッチコピー ＆ セクション構成案

### 1. ヒーローセクション (Hero Section)

- **メインコピー**: 「溜まったAI画像、一瞬でAIタグ整理。」
- **サブコピー**: 完全ローカルAI (WD14 Tagger) を搭載。外部サーバー送信ナシ、プライバシーを守りながら数万枚のイラストを爆速検索・スマート管理する次世代画像ビューア。
- **CTA ボタン**:
  - `[ 🚀 最新版をダウンロード (Windows) ]` (GitHub Releases へのリンク)
  - `[ 📖 GitHub リポジトリを見る ]`

### 2. 課題感と解決策 (Problem & Solution)

- ❌ **よくある悩み**:
  - AI生成画像やイラストがフォルダに何千枚・何万枚も溜まってカオス。
  - 「あの画像、どこだっけ…？」ファイル名が数字の羅列で探せない。
  - クラウドタグ付けサービスはプライバシーや容量オーバーが心配。
- ✅ **TaggedViewer の回答**:
  - **ローカルONNX AI** がフォルダ内の画像を全自動解析！
  - キャラクター特徴・髪型・背景・ポーズなどのタグを瞬時に付与。
  - 高速な AND 検索とプロンプトの全文検索で、欲しい画像へ1秒でアクセス。

### 3. 主な機能 (Key Features)

| アイコン | 機能名                                     | 説明                                                                                                   |
| :------- | :----------------------------------------- | :----------------------------------------------------------------------------------------------------- |
| 🤖       | **100% ローカル AI タグ付け**              | Hugging Face の WD14 ConvNeXt v2 モデルを内蔵。外部通信一切なしで安全・高速に全自動タグ付け。          |
| 📝       | **生成プロンプト抽出**                     | WebUI / ComfyUI の PNG Info を解析。プロンプト・Seed・パラメータの閲覧と、プロンプトの全文検索に対応。 |
| ☑️       | **複数選択と一括操作**                     | Ctrl / Shift で複数選択し、タグの一括追加・削除・未タグに戻すをまとめて実行。                          |
| 🏷️       | **カスタムタググループ**                   | 髪色・服装・構図など、よく使うタグをグループ化＆お気に入り登録してスマートフィルタリング。             |
| 🎬       | **ダイナミック Lightbox & スライドショー** | 画面を広く使えるノイズレス UI。ランダム・指定間隔のスライドショーでコレクション鑑賞が快適。            |
| ⚡       | **並列処理で高速スキャン**                 | PCスペックに合わせた並列処理数の調整。大容量ライブラリもストレスフリーで処理。                         |

---

## 🎨 Devin 用 React (Vite + Tailwind CSS) サンプルコンポーネント

Devinが GitHub リポジトリ `https://github.com/rshkkngtm08/taggedviewer` の紹介ページでそのまま使える JSX / TSX コンポーネント例です。

```tsx
import React from 'react'
import { Cpu, FileText, Filter, Play, ShieldCheck, Download, Github } from 'lucide-react'

export const TaggedViewerShowcase: React.FC = () => {
  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 font-sans selection:bg-indigo-500 selection:text-white">
      {/* Background Glow */}
      <div className="absolute top-0 left-1/2 -translate-x-1/2 w-full max-w-7xl h-96 bg-gradient-to-b from-indigo-600/20 via-purple-600/10 to-transparent blur-3xl pointer-events-none" />

      {/* Hero Section */}
      <section className="relative pt-24 pb-16 px-6 max-w-5xl mx-auto text-center">
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 text-sm font-medium mb-6">
          <ShieldCheck className="w-4 h-4" /> 100% 完全ローカル完結型 AI 画像ビューア
        </div>
        <h1 className="text-4xl md:text-6xl font-extrabold tracking-tight text-white mb-6 leading-tight">
          溜まったAI画像、
          <br className="hidden sm:inline" />
          <span className="bg-clip-text text-transparent bg-gradient-to-r from-indigo-400 via-purple-300 to-pink-400">
            ローカルAIで一瞬にスマート整理。
          </span>
        </h1>
        <p className="text-lg md:text-xl text-slate-400 max-w-3xl mx-auto mb-10 leading-relaxed">
          TaggedViewer は、WD14 Tagger (ONNX Runtime) を内蔵した Tauri 2 (Rust)
          ベースの次世代画像管理ソフト。クラウド不要でプライバシーを守りながら、数万枚のコレクションを高速自動タグ付け・検索できます。
        </p>

        {/* Call to Actions */}
        <div className="flex flex-col sm:flex-row gap-4 justify-center items-center">
          <a
            href="https://github.com/rshkkngtm08/taggedviewer/releases/latest"
            target="_blank"
            rel="noreferrer"
            className="w-full sm:w-auto px-8 py-4 rounded-xl bg-gradient-to-r from-indigo-500 to-purple-600 hover:from-indigo-600 hover:to-purple-700 text-white font-bold shadow-lg shadow-indigo-500/25 transition-all transform hover:-translate-y-0.5 flex items-center justify-center gap-2"
          >
            <Download className="w-5 h-5" />
            TaggedViewer をダウンロード
          </a>
          <a
            href="https://github.com/rshkkngtm08/taggedviewer"
            target="_blank"
            rel="noreferrer"
            className="w-full sm:w-auto px-8 py-4 rounded-xl bg-slate-900 border border-slate-800 hover:bg-slate-800 text-slate-200 font-semibold transition-all flex items-center justify-center gap-2"
          >
            <Github className="w-5 h-5" />
            GitHub で見る
          </a>
        </div>
      </section>

      {/* Feature Grid */}
      <section className="py-16 px-6 max-w-6xl mx-auto">
        <h2 className="text-2xl md:text-3xl font-bold text-center mb-12 text-white">
          なぜ TaggedViewer が選ばれるのか？
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-8">
          <FeatureCard
            icon={<Cpu className="w-6 h-6 text-indigo-400" />}
            title="完全ローカル AI タグ付け"
            description="WD14 ConvNeXt v2 モデルを内蔵。画像を外部サーバーへ送信せず、ローカル PC のパワーで爆速自動スキャン。"
          />
          <FeatureCard
            icon={<FileText className="w-6 h-6 text-purple-400" />}
            title="生成プロンプト (PNG Info) 抽出"
            description="WebUIやComfyUIで作成された画像からプロンプト、ネガティブプロンプト、Seed等のメタデータを瞬時に表示。"
          />
          <FeatureCard
            icon={<Filter className="w-6 h-6 text-pink-400" />}
            title="カスタムタググループ & 高速検索"
            description="キャラ特徴や構図などのタグをまとめたグループを作成。お気に入りピン留めや高速 AND 検索に対応。"
          />
        </div>
      </section>
    </div>
  )
}

const FeatureCard: React.FC<{ icon: React.ReactNode; title: string; description: string }> = ({
  icon,
  title,
  description,
}) => (
  <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800/80 hover:border-indigo-500/50 transition-all hover:shadow-xl hover:shadow-indigo-500/5">
    <div className="p-3 rounded-xl bg-slate-800/80 w-fit mb-4">{icon}</div>
    <h3 className="text-xl font-semibold text-white mb-2">{title}</h3>
    <p className="text-slate-400 text-sm leading-relaxed">{description}</p>
  </div>
)
```
