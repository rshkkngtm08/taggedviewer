# オーナー作業 (あなたの確認・判断待ち)

TaggedViewer Tauri 2 移行 (v2.0.0) で、あなたの判断・用意・実機操作が要る項目。
2026-12-19 の回答を反映した最新版。終わったらチャットで伝えれば、こちらで残りを引き継ぐ。

## 決定済み (作業不要)

- **コード署名はしない**: 費用をかけない方針で確定。NSIS 版は SmartScreen の警告が出る。
  Store 版は Microsoft が署名するため警告は出ない。
- **`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` は登録しない**: 秘密鍵にパスワードを付けていないため。
  登録場所は Repository secrets で合っている (空の値は保存できない仕様)。リリースワークフローから
  パスワードの参照は削除済み。
- **構成の移行 (`poc/tauri` → 本体、Electron 撤去) と `main` マージ**: Tauri 移行のリリース判断が
  出てから。今は何もしない。
- **実機確認**: 後日まとめて実施。こちらで自動 E2E は完走済み。

## 1. fp16 モデルを GitHub Releases に置く (あなたの作業)

方針: リポジトリへのコミットではなく、**GitHub Releases の資産**に置く (1 ファイル 100 MB 制限を
回避でき、2 GB まで可)。コードは次の URL から取得するよう実装済み。失敗時は Hugging Face の
fp32 に自動でフォールバックする。

```
https://github.com/rshkkngtm08/taggedviewer/releases/download/models-wd14-v1/wd-v1-4-convnext-tagger-v2.fp16.onnx
```

**手順 (どちらか)**
- Web UI: GitHub の Releases → Draft a new release。
  - Tag: `models-wd14-v1` (Create new tag on publish)
  - Title: 例 `WD14 fp16 model`
  - ファイル `temp/quant/model-fp16.onnx` を、名前を `wd-v1-4-convnext-tagger-v2.fp16.onnx` に
    変えて添付する。
  - **「Set as a pre-release」を必ず ON にする。** ON にしないとこのリリースが「最新」になり、
    自動更新の `latest.json` が取れなくなる。
- CLI (`gh` がログイン済みのとき):
  ```bash
  cp temp/quant/model-fp16.onnx temp/wd-v1-4-convnext-tagger-v2.fp16.onnx
  gh release create models-wd14-v1 temp/wd-v1-4-convnext-tagger-v2.fp16.onnx \
    --prerelease --title "WD14 fp16 model" --notes "WD14 ConvNeXt v2 fp16 model for TaggedViewer"
  ```

**完了の合図**: 「fp16 を置いた」と伝える。こちらで実 URL からの取得を確認する。

## 2. 自動更新の署名鍵を確認・保管する

- Repository secrets に `TAURI_SIGNING_PRIVATE_KEY` があること (中身は
  `temp/taggedviewer-updater.key` の 1 行の文字列)。パスワードの secret は不要。
- 秘密鍵を安全な場所 (パスワード管理ツール・オフラインのバックアップ) に保管する。`temp/` は消える。
- 鍵を失うと以後の更新を署名できない。作り直すと既存 v2.0.0 からの自動更新は効かなくなる。
- 中身はチャットに書かない。

**完了の合図**: バックアップを取ったら伝える。

## 3. Microsoft Store (MSIX) への提出 (あなたの作業)

identity は確認済みで、MSIX のマニフェストに反映済み。パッケージ作成スクリプトも用意した。

| 項目 | 値 |
| --- | --- |
| Package/Identity/Name | `rshkkngtm08.TaggedViewer` |
| Package/Identity/Publisher | `CN=DF5436AB-7C5B-4531-8BCA-E8704617AAB5` |
| PublisherDisplayName | `rshkkngtm08` |
| Package Family Name | `rshkkngtm08.TaggedViewer_61fw4ptx2gzge` |
| Store ID | `9PKW2KP1R839` |
| パッケージの版 | `2.0.0.0` |

**用意・作業**
- パッケージを作る (リポジトリ直下、release ビルド後。Windows SDK の makeappx/makepri を使用):
  ```bash
  pwsh -NoProfile -File poc/tauri/tools/package-msix.ps1
  ```
  出力: `poc/tauri/src-tauri/target/release/bundle/msix/TaggedViewer_2.0.0.0_x64.msix`
  (未署名。Store が再署名する)。リリース CI でも作成し、タグ実行時は Release に添付する。
- Partner Center で 1.0.1.0 の状況を確認する。2.0.0.0 の新しい提出を作り、上の `.msix` を
  アップロードする (既存の提出の版を上げて差し替えでもよい)。
- `runFullTrust` の申請理由は `docs/store.md` の Tauri 版の文面を使う (Electron の
  「worker process」の記述を Tauri 向けに直したもの)。
- 提出はあなたのアカウント操作が必要。こちらはパッケージ作成と設定まで。

**完了の合図**: 提出したら伝える。審査で質問が来たら文面をこちらで用意する。

## 4. 実機確認 (リリース候補ができたら実施)

ビルド済みインストーラ:
`poc/tauri/src-tauri/target/release/bundle/nsis/TaggedViewer_2.0.0_x64-setup.exe`

**用意・作業**
- 一時的なテスト用フォルダと画像を用意する (実データのバックアップを取ってから触る)。
- **新規インストール**: インストール先・スタートメニュー・デスクトップショートカット・
  アンインストールを確認する。
- **Electron 版からの引き継ぎ**: Electron 版を使っていた環境で Tauri 版を入れ、
  `%APPDATA%\com.antigravity.taggedviewer` に前回ライブラリとモデルが移ること、元の
  `%APPDATA%\TaggedViewer` は消えないことを確認する。
- **基本操作**: ライブラリを開く、タグ付け (モデル初回 DL)、プロンプト検索、監視 (追加・削除・
  差し替え)、サムネイル (fast / high)、サムネイルの縦横比 (長い辺が 256、切り抜きなし)。
- **Explorer へのドラッグ**: 一覧の画像を Explorer へドラッグしてコピーできるか。
- **自動更新**: 2.0.0 を入れた状態で 2.0.1 を公開するか、テスト用の新しい版を GitHub Releases に
  出して、検知 → ダウンロード → 再起動 → 版が上がることを確認する (タグを push する前に相談)。
- **性能とメモリ**: 実ライブラリで起動・最初のサムネイル・タグ付け速度・メモリを記録する。

**完了の合図**: 結果 (OK / NG と再現手順) をチャットで伝える。NG はこちらで修正する。

## 5. リリース CI の実行と公開 (あなたの承認が必要)

`.github/workflows/release.yml` はタグ `v*` の push か手動実行で、テスト・NSIS ビルド・署名・
`latest.json`・MSIX 作成・Release 公開を行う。

- `feat/tauri-migration` を `main` にマージするか、タグを打つかを決める (こちらから push はしない)。
- まず Actions の「Release」を `workflow_dispatch` で実行し、成果物と `latest.json` を確認する。
- 問題なければ `v2.0.0` タグで公開する。バージョンを上げるときは
  `poc/tauri/src-tauri/Cargo.toml` と `tauri.conf.json` を揃える。

## 参考: こちら側 (エージェント) の残りで、あなたの作業が不要なもの

- IPC ハンドラ全体の単体テスト (設定・タグ操作・グループ・スマートフォルダなど)。
- 上記の結果を受けた実装・設定・検証。

## 確認コマンド

```bash
cd poc/tauri/src-tauri && cargo test
cd poc/tauri/src-tauri && cargo clippy --all-targets -- -D warnings
node poc/tauri/tests/e2e.cjs
E2E_REAL_MODEL=1 node poc/tauri/tests/e2e.cjs   # test_models/ にモデルがあるとき
pwsh -NoProfile -File poc/tauri/tools/package-msix.ps1
cd poc/tauri/src-tauri && cargo tauri build --bundles nsis
```
