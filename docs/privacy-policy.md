# プライバシーポリシー / Privacy Policy

TaggedViewer (以下「本アプリ」) のプライバシーポリシーです。
最終更新日: 2026-12-19

## 日本語

### 収集する情報

本アプリは、利用者の個人情報・利用状況・画像・タグ・フォルダのパスを**収集しません**。
アカウント登録もありません。テレメトリ、利用統計、クラッシュレポートの送信も行いません。

### 画像の取り扱い

本アプリは、利用者が選んだフォルダの画像を端末内でのみ読み込み、WD14 Tagger (ONNX Runtime)
によるタグ付けをローカルで実行します。画像や解析結果を外部のサーバーへ送信することは
ありません。

### 外部への通信

本アプリが行う通信は次の 2 つだけです。いずれも画像やタグの内容を含みません。

1. **AI モデルのダウンロード**: 初回のタグ付け時に、モデルとタグ一覧を取得して端末内に
   保存します。まず GitHub Releases (`https://github.com/rshkkngtm08/taggedviewer/releases`)
   の fp16 モデル (`wd-v1-4-convnext-tagger-v2.fp16.onnx`) を試し、取得できない場合は
   Hugging Face (`https://huggingface.co/SmilingWolf/wd-v1-4-convnext-tagger-v2`) から
   fp32 モデル (`model.onnx`) を取得します。`selected_tags.csv` は Hugging Face から取得します。
   2 回目以降は保存済みのファイルを使います。
2. **更新の確認** (Microsoft Store 版を除く): 起動時と設定画面からの手動確認で、GitHub
   Releases の更新情報 (`https://github.com/rshkkngtm08/taggedviewer/releases/latest/download/latest.json`)
   を取得します。更新がある場合は、署名付きの更新パッケージも同じ GitHub Releases から
   ダウンロードします。Microsoft Store 版では行いません (更新は Store が配信します)。

これらの HTTPS リクエストには、IP アドレスや User-Agent など通信に通常付随する情報が
含まれます。本アプリの開発者は、それらを取得・保存・利用しません。Hugging Face と GitHub
における情報の取り扱いは、各サービスのプライバシーポリシーに従います。

設定画面のリンクなどから外部サイトを開く操作は、利用者の既定のブラウザで行われます。

### 端末内に保存するファイル

本アプリは次のファイルを端末内にのみ保存します。いずれも外部へ送信されません。

- ライブラリのフォルダ内の `.taggedviewer/taggedviewer.sqlite` (画像の一覧、タグ、設定)
- アプリのデータフォルダ (`%APPDATA%\com.antigravity.taggedviewer`) の
  `poc-state.json` (最後に開いたライブラリ)、`thumbnails/` (サムネイルのキャッシュ)、
  `models/` (ダウンロードしたモデル)。従来版から初回起動時に設定とモデルを一度だけコピーします

これらは利用者が削除できます。アンインストールしてもライブラリ内の DB は残ります。

### Microsoft Store 版について

Microsoft Store から入手した場合、アプリの配布・課金・入手に関する情報は Microsoft が
処理します。本アプリの開発者は、それらの情報を受け取りません。

### 子どものプライバシー

本アプリは年齢を問わず個人情報を収集しないため、子どもの個人情報も収集しません。

### 変更

本ポリシーを変更したときは、このページを更新します。

### お問い合わせ

不具合やプライバシーに関するお問い合わせは
[GitHub の Issues](https://github.com/rshkkngtm08/taggedviewer/issues) へお願いします。

---

## English

### Information we collect

TaggedViewer does not collect personal information, usage data, images, tags or folder paths.
There are no accounts, no telemetry, no analytics and no crash reporting.

### How images are handled

Images in the folder you choose are read and tagged locally with WD14 Tagger (ONNX Runtime).
Images and their analysis results are never uploaded anywhere.

### Network requests

The app makes only these two kinds of requests, neither of which contains image or tag data.

1. **Model download**: on the first tagging run, the app downloads the model and tag list
   and stores them on the device. It first tries the fp16 model
   (`wd-v1-4-convnext-tagger-v2.fp16.onnx`) from GitHub Releases
   (`https://github.com/rshkkngtm08/taggedviewer/releases`). If that is not available, it
   downloads the fp32 model (`model.onnx`) from Hugging Face
   (`https://huggingface.co/SmilingWolf/wd-v1-4-convnext-tagger-v2`). `selected_tags.csv` is
   downloaded from Hugging Face. Later runs reuse the stored files.
2. **Update check** (not in the Microsoft Store build): at startup and on a manual check, the
   app asks GitHub Releases for the update manifest
   (`https://github.com/rshkkngtm08/taggedviewer/releases/latest/download/latest.json`) and, if an
   update exists, downloads the signed update package from the same GitHub Releases. It asks for the latest
   release. The Microsoft Store build does not do this; the Store delivers updates.

These HTTPS requests carry the information normally included in a request, such as the IP
address and User-Agent. The developer does not collect, store or use it. How Hugging Face and
GitHub handle data is described in their own privacy policies.

Links opened from the app are opened in your default browser.

### Files stored on your device

The app stores the following locally; nothing is uploaded.

- `.taggedviewer/taggedviewer.sqlite` inside the library folder (image list, tags, settings)
- `poc-state.json` (last opened library), `thumbnails/` (thumbnail cache) and `models/`
  (downloaded model) in the app data folder (`%APPDATA%\com.antigravity.taggedviewer`). On
  the first launch, settings and models from the previous version are copied once

You can delete these files. Uninstalling the app leaves the library database in place.

### Microsoft Store build

When the app is obtained from the Microsoft Store, Microsoft handles distribution, purchase
and acquisition data. The developer does not receive it.

### Children's privacy

The app collects no personal information from anyone, including children.

### Changes

If this policy changes, this page will be updated.

### Contact

Please report issues or privacy questions through
[GitHub Issues](https://github.com/rshkkngtm08/taggedviewer/issues).
