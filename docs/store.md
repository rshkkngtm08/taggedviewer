# Microsoft Store への提出

## 現在の状態

- 公開済みは **1.0.0.0** (Electron 版 1.0.x)。**1.0.1.0** は申請済み
- 2026-12-21: Tauri 2 版 **2.0.0.0** の MSIX を作成して Release (v2.0.0) に添付し、
  Partner Center に提出済み。審査の結果待ち (`OWNER_TASKS.md`)

## パッケージの作り方 (Tauri 2 / MSIX)

現在の配布は Tauri 2 版の MSIX だけを使う。Electron 版の `.appx` と `electron-builder` は
2026-12-21 に撤去した。

```bash
# 1. release ビルド (リポジトリ直下。DirectML.dll を resources へコピーしてからビルド)
npm run build:ui
cd src-tauri && cargo build --release
cp -L target/release/DirectML.dll resources/DirectML.dll
cd ..
# 2. 未署名 MSIX を作る (Windows SDK の makeappx / makepri が必要)
pwsh -NoProfile -File tools/package-msix.ps1
```

- 出力は `src-tauri/target/release/bundle/msix/TaggedViewer_<版>_x64.msix`
- Tauri 2 は MSIX を直接出力しないため、`tools/package-msix.ps1` が `makeappx.exe` /
  `makepri.exe` で release の実行ファイル・`DirectML.dll`・`THIRD_PARTY_NOTICES.md`・
  タイル画像 (`build/icon.png` から生成) を包む
- マニフェストは `src-tauri/windows/msix/AppxManifest.xml`。identity は Partner Center の値
  (`rshkkngtm08.TaggedViewer` / `CN=DF5436AB-7C5B-4531-8BCA-E8704617AAB5` / `rshkkngtm08`)、
  capability は `runFullTrust` のみ
- 版は `src-tauri/Cargo.toml` の semver を 4 桁にして入れる (例: `2.0.0` → `2.0.0.0`。
  MSIX は Major を 0 にできない)。バージョンを上げるときは `src-tauri/Cargo.toml`・
  `src-tauri/tauri.conf.json`・`package.json`・`.github/workflows/release.yml` の
  `releaseBody` を揃える
- 未署名のまま Partner Center にアップロードする (Store が再署名する)
- リリース CI でも同じスクリプトを実行し、成果物を artifact に上げる。タグ実行時は Release にも添付する
- 生成した MSIX は展開して `AppxManifest.xml`・`Assets/`・`resources.pri`・`taggedviewer.exe`・
  `DirectML.dll`・`THIRD_PARTY_NOTICES.md` を確認する (2026-12-21 に 2.0.0.0、22.4 MB を確認)
- `makeappx` によるパッケージには `AppxBlockMap.xml` が入り、`resources.pri` は `makepri` で
  言語リソース (en-us / ja-jp) 入りで作る

## 提出時の注意 (Tauri 2 版)

- `TaggedViewer_2.0.0.0_x64.msix` (未署名) を Partner Center にアップロードする。署名は Store が行う
- 版を上げるときは新しい提出を作るか、既存の提出の版番号を上げて `.msix` を差し替える
- 自動更新は実行ファイルが `WindowsApps` 配下にあるとき無効になる (`src-tauri/src/ipc.rs` の
  `is_store_managed`)。更新は Store が配信する
- 初回起動時のデータ置き場所 (`%APPDATA%\com.antigravity.taggedviewer`)、Electron 版からの
  引き継ぎ、タグ付け (モデル取得)、Explorer ドラッグは実機で確認する (`OWNER_TASKS.md`)
- プライバシーポリシーは共通 (`docs/privacy-policy.md`、最終更新 2026-12-19)

### runFullTrust の申請理由 (Tauri 2 版 2.0.0.0 用、600 文字まで)

> Users pick folders on their disks or network shares. The app reads the images, builds
> thumbnails, and keeps its library in its own app data folder. A packaged app can only open
> files inside its package, so full trust is needed to read the folders the user picks,
> including removable drives. The local AI tagger loads native DLLs for CPU and GPU
> inference, which cannot run inside the app container. The app needs no administrator
> rights and installs no services or drivers.

### 「このバージョンの新機能」の文面 (2.0.0.0 用)

Partner Center の Store 一覧 > 「このバージョンの新機能」に入れる文。プレーンテキスト向け、
1500 文字の上限に収まる短さにしている。性能は再計測前なので速度の表現は入れない。

日本語 (ja-JP):

```text
アプリを作り直し、インストーラと初回のダウンロードが小さくなりました。
- パッケージのサイズが約 22 MB になりました (以前は約 180 MB)
- 初回のモデルダウンロードが約 185 MB で、以前の半分になりました
- 画面と機能はこれまでどおりです。既存のライブラリとタグはそのまま使えます
```

英語 (en-US):

```text
TaggedViewer is rebuilt, with a much smaller package and a smaller first-time download.
- The package is now about 22 MB (it was about 180 MB)
- The first model download is now about 185 MB, half of the earlier size
- All screens and features work as before. Your existing library and tags carry over
```

### 実装済みの前提

- 実行ファイルが `WindowsApps` 配下にあるときは自動更新を無効にする (`src-tauri/src/ipc.rs` の
  `is_store_managed`)。更新は Store が配信する
- バンドルは NSIS (`currentUser`) を既定とし、MSIX は別のバンドルとして作る
- `DirectML.dll` を同梱するため、ライセンス表記 (`src-tauri/resources/THIRD_PARTY_NOTICES.md`) を同梱
- モデルは初回取得、画像は端末内だけで処理する (プライバシーポリシーは共通)

## 履歴: Electron 版 1.0.x の提出

1.0.x は `electron-builder` の `.appx` (639 → 180 MB) を `npm run dist:store` で作り、
提出した。Electron 実装の撤去 (2026-12-21) に伴い、このコマンド・`electron-builder.yml`・
`src/main` の判定コードはリポジトリに無い (ストア版の判定は Tauri 版の `is_store_managed` が
引き継いでいる)。当時の審査で使った文面は、追加質問に答えるときのために残す。

### Electron 版 1.0.x で提出した runFullTrust の理由 (600 文字制限)

> Users pick folders on their disks or network shares. The app reads the images, builds
> thumbnails, and keeps its library in its own app data folder. A packaged app can only open
> files inside its package, so full trust is needed to read the folders the user picks,
> including removable drives. The local AI tagger loads native DLLs in worker processes,
> which cannot run in the app container. The app needs no administrator rights and installs
> no services or drivers.

言いたいことは 3 つ。ユーザーが選んだフォルダのファイルを読む必要がある (パッケージの
コンテナ外)。AI のネイティブ DLL はコンテナ内で動かない。管理者権限・サービス・ドライバは
使わない。「Electron だから」とは書かない (機能で説明するほうが通る)。

### Electron 版で追加質問に来たときのために残した全文

> TaggedViewer is a desktop image viewer and tagger for large local image collections. The app
> lets users pick any folder on their own disks, removable drives or network shares. It then
> reads the image files in that folder, creates thumbnails, and keeps a searchable library in
> its own app data folder.
>
> A packaged Windows app runs inside a container and can only open files inside its own
> package. TaggedViewer must read image files from folders that the user selects anywhere on
> the file system, including very large folders and removable drives. The app also watches
> those folders for changes. Each scan can read thousands of files.
>
> The app runs its tagger model locally. The inference runs in separate worker processes that
> load native DLLs (onnxruntime with DirectML) for CPU/GPU use. These native libraries and the
> process model cannot run inside the app container.
>
> The capability is used only for these local features. The app does not need administrator
> rights, does not install services or drivers, does not change system settings, and does not
> send the user's images anywhere. Image files are read only. The app writes only in its own
> app data folder. On first use it downloads the tagger model (about 370 MB) from Hugging Face
> over HTTPS with normal user-level network access.

### Electron 版 1.0.x の提出時の注意 (当時の記録)

- 既存の提出の版番号を上げて `.appx` を差し替える。新しい capability を足したときにだけ
  再承認が要る (1.0.0.0 で承認済みの内容から変えていない)
- プライバシーポリシーは `docs/privacy-policy.md`。公開 URL は GitHub の blob を使っている
- ストア版は自動更新を使わない (当時は `process.windowsStore` で判定)
