# オーナー作業 (あなたの確認・判断待ち)

TaggedViewer Tauri 2 移行 (v2.0.0) で、あなたの判断・用意・実機操作が要る項目。
2026-12-19 の回答を反映した最新版。終わったらチャットで伝えれば、こちらで残りを引き継ぐ。

## 決定済み (作業不要)

- **コード署名はしない**: 費用をかけない方針で確定。NSIS 版は SmartScreen の警告が出る。
  Store 版は Microsoft が署名するため警告は出ない。
- **`TAURI_SIGNING_PRIVATE_KEY_PASSWORD` は登録しない**: 秘密鍵にパスワードを付けていないため。
  登録場所は Repository secrets で合っている (空の値は保存できない仕様)。リリースワークフローから
  パスワードの参照は削除済み。
- **構成の移行 (`poc/tauri` → 本体、Electron 撤去)**: `refactor/tauri-layout` ブランチで
  実施し、2026-12-21 に `main` へマージして push 済み。
- **実機確認**: 2026-12-19 に実施し OK との回答。自動更新と性能計測は別途。

## 完了済み (2026-12-19)

- **自動更新の署名鍵**: `TAURI_SIGNING_PRIVATE_KEY` は Repository secrets に登録済み。
  秘密鍵のバックアップも取得済み。パスワードの secret は不要。
- **fp16 モデルの公開**: GitHub Releases の事前リリース `models-wd14-v1` に
  `wd-v1-4-convnext-tagger-v2.fp16.onnx` (194,103,035 bytes) を確認済み。
  URL は 200 を返し、事前リリースなので `latest` は v1.0.1 のまま。
  URL: `https://github.com/rshkkngtm08/taggedviewer/releases/download/models-wd14-v1/wd-v1-4-convnext-tagger-v2.fp16.onnx`

## 1. Microsoft Store (MSIX) への提出 (あなたの作業)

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
  pwsh -NoProfile -File tools/package-msix.ps1
  ```
  出力: `src-tauri/target/release/bundle/msix/TaggedViewer_2.0.0.0_x64.msix`
  (未署名。Store が再署名する)。リリース CI でも作成し、タグ実行時は Release に添付する。
- Partner Center で 1.0.1.0 の状況を確認する。2.0.0.0 の新しい提出を作り、上の `.msix` を
  アップロードする (既存の提出の版を上げて差し替えでもよい)。
- `runFullTrust` の申請理由は `docs/store.md` の Tauri 版の文面を使う (Electron の
  「worker process」の記述を Tauri 向けに直したもの)。
- 提出はあなたのアカウント操作が必要。こちらはパッケージ作成と設定まで。

**完了の合図**: 提出したら伝える。審査で質問が来たら文面をこちらで用意する。

## 2. 実機確認 (2026-12-19 に OK)

ビルド済みインストーラ:
`src-tauri/target/release/bundle/nsis/TaggedViewer_2.0.0_x64-setup.exe`

**確認済み (2026-12-19 OK)**
- 新規インストール、Electron 版からの引き継ぎ、基本操作 (タグ付け・プロンプト検索・監視・
  サムネイル)、Explorer へのドラッグ。

**残り (新しい版の公開が必要)**
- **自動更新**: 2.0.0 を入れた状態で 2.0.1 を公開するか、テスト用の新しい版を GitHub Releases に
  出して、検知 → ダウンロード → 再起動 → 版が上がることを確認する (タグを push する前に相談)。
- **性能とメモリ**: 実ライブラリで起動・最初のサムネイル・タグ付け速度・メモリを記録する。

**完了の合図**: 自動更新や計測の結果をチャットで伝える。NG はこちらで修正する。

## 3. リリース CI の実行と公開 (あなたの承認が必要)

`.github/workflows/release.yml` はタグ `v*` の push か手動実行で、テスト・NSIS ビルド・署名・
`latest.json`・MSIX 作成・Release 公開を行う。

- `feat/tauri-migration` は `main` にマージして push 済み (2026-12-21)。
- Actions の「Release」を `main` で `workflow_dispatch` 実行済み (2026-12-21、成功)。この実行では
  タグも Release も作られない。artifact の NSIS (`TaggedViewer_2.0.0_x64-setup.exe` 18.7 MB と
  `.sig`) と MSIX (`TaggedViewer_2.0.0.0_x64.msix` 22.4 MiB、中身とマニフェスト) を確認済み。
- `v2.0.0` タグを push し、Release を公開済み (2026-12-21)。Release は `TaggedViewer v2.0.0`、
  Latest。資産は `latest.json`・`TaggedViewer_2.0.0_x64-setup.exe` (18.7 MB)・`.sig`・
  `TaggedViewer_2.0.0.0_x64.msix` (22.4 MiB)。`latest.json` の `notes` に Release 本文が入ることを確認。
- 残り (オーナー判断): MSIX の審査待ち、自動更新の実機確認 (次の版を出す必要がある)、
  性能とメモリの再計測。バージョンを上げるときは `src-tauri/Cargo.toml` と
  `src-tauri/tauri.conf.json` と `package.json` と `release.yml` の `releaseBody` を揃える
  (手順は `docs/tauri.md` の「リリース手順」)。

## 参考: こちら側 (エージェント) の残りで、あなたの作業が不要なもの

- 上記の結果を受けた実装・設定・検証。

## 確認コマンド

```bash
npm run test:unit
cd src-tauri && cargo test
cd src-tauri && cargo clippy --all-targets -- -D warnings
node tests/e2e.cjs
E2E_REAL_MODEL=1 node tests/e2e.cjs   # test_models/ にモデルがあるとき
pwsh -NoProfile -File tools/package-msix.ps1
cd src-tauri && cargo tauri build --bundles nsis
```
