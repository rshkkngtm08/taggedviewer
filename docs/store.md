# Microsoft Store への提出

## 現在の状態

- 2026-12-10 時点で Store に公開済みなのは **1.0.0.0** のみ
- **1.0.1.0** を申請中。中身は効率化 (サムネイル先読み・生成の一本化) と配布サイズ削減
  (`.appx` 639 → 180 MB)。手順と経緯は `CHANGELOG.md` の 2026-12-08 / 2026-12-10 の節
- 2026-12-19: Tauri 2 版 **2.0.0.0** の MSIX をローカルで生成・内容確認済み (22.4 MB)。
  Store への提出は未実施 (`OWNER_TASKS.md`)。1.0.1.0 の審査状況は Partner Center で要確認

## パッケージの作り方

```bash
npm run dist:store   # build + electron-builder --win appx --publish never
```

- 出力は `dist/TaggedViewer <version>.appx`。Store が再署名するので未署名のままでよい
- identity は `electron-builder.yml` の `appx` に直書きする (Partner Center の値をそのまま)。
  設定は `tests/packaging.test.ts` で固定している
- バージョンは `package.json` に従い `1.0.1.0` になる。MSIX は Major を 0 にできないため
  1 系のまま上げる

## runFullTrust の申請理由

`.appx` には `rescap:Capability Name="runFullTrust"` が入る (electron-builder が付ける)。
これは「制限付き機能」で、Partner Center の「Restricted capabilities」で理由の入力が要る。
審査には数日かかることがあり、入力欄は **600 文字まで**。

### Electron 版 1.0.x で提出した文 (600 文字制限)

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

## 提出時の注意 (Electron 版 1.0.x)

- 既存の提出の版番号を上げて `.appx` を差し替える。新しい capability を足したときにだけ
  再承認が要る (今回は 1.0.0.0 で承認済みの内容から変えていない)
- プライバシーポリシーは `docs/privacy-policy.md`。公開 URL は GitHub の blob を使っている
- ストア版は自動更新を使わない (`src/main/distribution.ts` の `process.windowsStore` 判定)

## 提出時の注意 (Tauri 2 版 2.0.0.0)

- `TaggedViewer_2.0.0.0_x64.msix` (未署名) を Partner Center にアップロードする。署名は Store が行う
- 自動更新は実行ファイルが `WindowsApps` 配下にあるとき無効になる (`ipc.rs` の `is_store_managed`)
- 初回起動時のデータ置き場所 (`%APPDATA%\com.antigravity.taggedviewer`)、Electron 版からの
  引き継ぎ、タグ付け (モデル取得)、Explorer ドラッグは実機で確認する (`OWNER_TASKS.md`)
- プライバシーポリシーは共通 (`docs/privacy-policy.md`、最終更新 2026-12-19)

## Tauri 2 版 (2.0.0) の MSIX

### パッケージの作り方

```bash
pwsh -NoProfile -File poc/tauri/tools/package-msix.ps1
```

- 出力は `poc/tauri/src-tauri/target/release/bundle/msix/TaggedViewer_2.0.0.0_x64.msix`
- Tauri 2 は MSIX を直接出力しないため、Windows SDK の `makeappx.exe` / `makepri.exe` で
  release の実行ファイル・`DirectML.dll`・`THIRD_PARTY_NOTICES.md`・タイル画像を包む
- マニフェストは `poc/tauri/src-tauri/windows/msix/AppxManifest.xml`。identity は Partner Center の値
  (`rshkkngtm08.TaggedViewer` / `CN=DF5436AB-7C5B-4531-8BCA-E8704617AAB5` / `rshkkngtm08`)、
  版は Cargo.toml の semver を 4 桁にして `2.0.0.0` にする。capability は `runFullTrust` のみ
- 未署名のまま Partner Center にアップロードする (Store が再署名する)
- リリース CI でも同じスクリプトを実行し、成果物を artifact に上げる。タグ実行時は Release にも添付する
- ローカルで生成確認済み (22.4 MB、展開して AppxManifest.xml・assets・resources.pri・exe・DLL・
  THIRD_PARTY_NOTICES.md を確認)。実インストールと Store 提出前の認定テストは未実施
- `makeappx` によるパッケージには `AppxBlockMap.xml` が入り、`resources.pri` は `makepri` で
  言語リソース (en-us / ja-jp) 入りで作る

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

- 実行ファイルが `WindowsApps` 配下にあるときは自動更新を無効にする (`ipc.rs` の
  `is_store_managed`)。更新は Store が配信する
- バンドルは NSIS (`currentUser`) を既定とし、MSIX は別のバンドルとして作る
- `DirectML.dll` を同梱するため、ライセンス表記 (`src-tauri/resources/THIRD_PARTY_NOTICES.md`) を同梱
- モデルは初回取得、画像は端末内だけで処理する (プライバシーポリシーは共通)
