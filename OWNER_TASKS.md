# オーナー作業 (あなたの確認・判断待ち)

TaggedViewer Tauri 2 移行 (v2.0.0) のうち、あなたの判断・用意・実機操作が要る項目をまとめる。
各項目は「決めること」「用意・作業」「完了の合図」の順。終わったらチャットで伝えれば、
こちらで残りの実装・設定・検証を引き継ぐ。

更新: 2026-12-18

## 1. fp16 モデルの配布先を決める

現状は初回に fp32 モデル (`wd-v1-4-convnext-tagger-v2.onnx`、約 370 MB) と
`selected_tags.csv` を Hugging Face の `SmilingWolf/wd-v1-4-convnext-tagger-v2` から取得する。
DirectML 用の fp16 版 (`poc/tauri/tools/make_fp16.py` で作成可、約 185 MB) を置くと推論が約 2 倍速くなる。

**決めること**
- fp16 モデルの公開場所: (A) 自分の Hugging Face リポジトリ、(B) GitHub Releases の資産、
  (C) その他の HTTPS URL のどれにするか。
- 配布名 (例: `wd-v1-4-convnext-tagger-v2.fp16.onnx`)。

**用意・作業**
- 手元の fp16 モデルを選んだ場所にアップロードし、直接ダウンロードできる HTTPS URL を控える。
- ライセンス (WD14 Tagger / ConvNeXt v2 の配布元条件) を確認し、必要なら出典を添える。
- モデルはアプリに同梱しない方針 (初回取得) のままでよいか確認する。

**完了の合図**
- チャットで「fp16 の URL はこれ」と伝える。
- こちらで `DEFAULT_MODEL_FP16_URL` の追加、初回 DL (fp32 が無く fp16 だけでも起動できるようにするか、
  fp16 を先に取得して失敗時 fp32 にするか)、単体テスト・E2E・`THIRD_PARTY_NOTICES.md` を更新する。

## 2. 自動更新の署名鍵を保管・確認する

生成済みの鍵は `temp/taggedviewer-updater.key` (秘密鍵、パスワードなし) と
`temp/taggedviewer-updater.key.pub` (公開鍵)。公開鍵は `poc/tauri/src-tauri/tauri.conf.json` の
`plugins.updater.pubkey` に設定済み。

**用意・作業**
- GitHub リポジトリの Settings → Secrets and variables → Actions で次の secret を確認する。
  - `TAURI_SIGNING_PRIVATE_KEY`: `temp/taggedviewer-updater.key` の中身 (1 行の文字列)。パスは不可。
  - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`: 空。未登録でもワークフローは空文字を渡す。
- 秘密鍵を安全な場所 (パスワード管理ツール・オフラインのバックアップ) に保管する。`temp/` は消える。
- 鍵を失うと以後の更新を署名できない。鍵を作り直すと既存 v2.0.0 からの自動更新は効かなくなる。

**完了の合図**
- secret 登録済みであることと、秘密鍵のバックアップ先を確認したら伝える (中身はチャットに書かない)。

## 3. コード署名の用意

未署名の NSIS インストーラは SmartScreen の警告が出る。

**決めること**
- 証明書の種類: (A) 通常のコード署名証明書 (OV/EV、ハードウェアトークンかクラウド HSM)、
  (B) Azure Trusted Signing などのクラウド署名サービスのどちらにするか。

**用意・作業**
- 証明書またはクラウド署名の契約を用意する (個人・法人で要件が違う。購入前に要件を確認)。
- 選んだ方式に必要な値をそろえる:
  - 通常証明書: Tauri の Windows 署名設定 (`certificateThumbprint`、必要なら
    `digestAlgorithm` / `timestampUrl`) と、CI 用の PFX かトークン操作の手段。
  - クラウド署名: サービス側の設定と CI 用の資格情報。
- NSIS の署名は Tauri の `bundle.windows` 設定で行う。証明書のパスワードや秘密値は Git に置かず
  GitHub の secret に入れる。

**完了の合図**
- 方式と、用意できた資格情報の名前 (secret 名) をチャットで伝える。
- こちらで `tauri.conf.json`・`release.yml` に署名設定を入れ、署名付きビルドと SmartScreen を確認する。

## 4. Microsoft Store (MSIX) の確認と判断

- Partner Center で `1.0.1.0` の審査状況 (runFullTrust の承認待ちか) を確認する。
- Tauri 2 版を Store に出すか、当面 GitHub Releases の NSIS だけにするかを決める。
- 出す場合、Partner Center の値を確認する (既存の設定は `electron-builder.yml` の `appx`):
  - identityName: `rshkkngtm08.TaggedViewer`
  - publisher: `CN=DF5436AB-7C5B-4531-8BCA-E8704617AAB5`
  - publisherDisplayName: `rshkkngtm08`
  - displayName: `TaggedViewer`
  - 版: 4 桁。2.0.0 系は `2.0.0.0` にする (Store の版は前回より大きくする)。
- 新しい提出で必要な capability (`runFullTrust`) と審査理由は `docs/store.md` の文面を流用する。
- MSIX パッケージの作成方法 (Tauri の MSIX 出力か別ツールか) はこちらで調べる。あなたには
  Partner Center のアカウント操作と提出の最終確認をお願いする。

**完了の合図**
- 「Store に出す / 出さない」と、Partner Center の版・identity に変更がないか伝える。

## 5. 実機での確認

ビルド済みインストーラ (最新):
`poc/tauri/src-tauri/target/release/bundle/nsis/TaggedViewer_2.0.0_x64-setup.exe`
(要再ビルド時: `cd poc/tauri/src-tauri && cargo tauri build --bundles nsis`)

**用意・作業**
- 一時的なテスト用フォルダと画像を用意する (実データのバックアップを取ってから触る)。
- **新規インストール**: インストーラを実行し、インストール先・スタートメニュー・デスクトップ
  ショートカット・アンインストールを確認する。
- **Electron 版からの引き継ぎ**: Electron 版を使っていた環境で Tauri 版を入れ、
  `%APPDATA%\com.antigravity.taggedviewer` に前回ライブラリとモデルが移ること、元の
  `%APPDATA%\TaggedViewer` は消えないことを確認する。
- **基本操作**: ライブラリを開く、タグ付け (モデル初回 DL)、プロンプト検索、監視 (追加・削除・
  差し替え)、サムネイル (fast / high)、サムネイルの縦横比 (長い辺が 256、切り抜きなし) を確認する。
- **Explorer へのドラッグ**: 一覧の画像を Explorer へドラッグしてコピーできるか確認する。
- **自動更新**: 2.0.0 を入れた状態で 2.0.1 を公開するか、テスト用の新しい版を GitHub Releases に
  出して、更新の検知 → ダウンロード → 再起動 → 版が上がることを確認する。手順は
  リリースタグ (`v2.0.1` など) を push する前に相談。
- **性能とメモリ**: 実ライブラリ (数千枚程度) で起動・最初のサムネイル・タグ付け速度・メモリを
  記録し、`poc/tauri/README.md` の計測と同じ条件で伝える (数値は `docs/performance.md` に移す)。

**完了の合図**
- 結果 (OK / NG と再現手順) をチャットで伝える。NG はこちらで修正する。

## 6. リリース CI と公開の判断

`.github/workflows/release.yml` はタグ `v*` の push か手動実行で、テスト・NSIS ビルド・署名・
`latest.json` 付き GitHub Release 公開を行う。未実行のため、初回は次の順で確認する。

**用意・作業 (あなたの承認が必要)**
- `feat/tauri-migration` を `main` にマージするか、タグを打つかを決める (こちらから push はしない)。
- まず Actions の「Release」を `workflow_dispatch` で実行し、成果物と `latest.json` を確認する。
- 問題なければ `v2.0.0` タグで公開する。公開前に既存リリースの資産名との違いを確認する
  (Electron 版の資産と Tauri 版の資産は名前が違う)。
- バージョンを上げるときは `poc/tauri/src-tauri/Cargo.toml` と `tauri.conf.json` の両方を揃える。

**完了の合図**
- 「Release を実行してよい / タグを打った」と伝える。こちらでログを確認して修正する。

## 7. 構成の移行判断 (poc/tauri → 本体)

現在は `poc/tauri/` が実体で、Electron 版 (`src/main`・electron-builder・関連依存) が残る。
`TODO.md` の「1. 仕様・ドキュメント・構成」のうち、本体構成への移動と Electron 実装の撤去は
規模が大きいため未着手。

**決めること**
- 移す時期: (A) 実機確認とリリース CI が通ってから、(B) 今すぐのどちらにするか。
- Electron 版のサポート終了時期 (v1 系の更新を続けるか)。

**完了の合図**
- 方針を伝える。決まればこちらで移動・依存削除・CI 更新を段階的に行う。

## 参考: こちら側 (エージェント) の残りで、あなたの作業が不要なもの

- IPC ハンドラ全体の単体テスト (設定・タグ操作・グループ・スマートフォルダなど)。
- 実モデル推論の opt-in テスト (モデルを置いた環境で `RUN_INTEGRITY=1` 相当を実行)。
- 上記 1〜7 の結果を受けた実装・設定・検証。

## 確認コマンド (必要なら)

```bash
cd poc/tauri/src-tauri && cargo test
cd poc/tauri/src-tauri && cargo clippy --all-targets -- -D warnings
node poc/tauri/tests/e2e.cjs
cd poc/tauri/src-tauri && cargo tauri build --bundles nsis
```
