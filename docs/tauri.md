# TaggedViewer Tauri 2 (Rust)

TaggedViewer v2 系の Tauri 2 (Rust) 実装。Rust は `src-tauri/`、フロントのビルドは `ui/`、
共有 UI は `src/renderer/src` にある (2026-12-21 に `poc/tauri/` から本体構成へ移した)。
ライブラリ DB の形式は旧 Electron 版と同じ (`<ライブラリ>/.taggedviewer/taggedviewer.sqlite`、
スキーマバージョン 1) で、初回起動時に Electron 版の設定とモデルを引き継ぐ。

## 動く範囲

- ライブラリを開く (`--library <path>`、`TAGGEDVIEWER_POC_LIBRARY`、前回のライブラリ、ダイアログ)
- 走査・同期 (新規登録、mtime 変更で `processed=0`、消えたファイルの削除)
- 既存 React レンダラー (`src/renderer/src`) をそのまま表示し、一覧・タグ絞り込み・
  サイドバー・タググループ・スマートフォルダ・Lightbox・検索 UI を使う
- `media` カスタムプロトコル (`http://media.localhost/...`) で元画像と 256px JPEG サムネイルを返す
  (DB に登録済みのパスだけ)
- サムネイルの fast 経路は Windows の Shell サムネイル API (`IShellItemImageFactory::GetImage`)
  とアンシャープ (sigma 0.8)。失敗したときは `image` クレートのデコードに落とす。
  サムネイルは縦横の長い方を最長 (256px) として、縦横比を保ったまま正方形の枠に収める
  (切り抜かない。fast / high の両経路で長辺を 256 に揃える)。`thumbnailQuality = high` は
  `image` クレートでデコードして同じ規則で縮小する。
  キャッシュは 512MB 上限の LRU (5 分間隔、読んだら mtime を更新)
- WD14 推論 (`ort` 2.0.0-rc.15 + ONNX Runtime 1.31、DirectML → 失敗時は CPU)。既存と同じモデル・
  同じ前処理 (448x448 にリサイズ、0..255 の RGB、閾値 0.35)、結果を DB に書き込む。
  fp16 モデルがあれば DirectML では fp16 を使う (約 2 倍速、main 約 480 MB)。CPU に
  落ちたときは fp32 モデルを使う (結果は fp32 と同じ)
- 未処理画像のタグ付けキューを `threadCount` 本のスレッドでバックグラウンド実行し、
  `scan:start` / `scan:progress` / `scan:complete` を送る
- モデルが `models/` に無ければ初回にダウンロードする。GitHub Releases の事前リリース
  `models-wd14-v1` の fp16 モデル (`wd-v1-4-convnext-tagger-v2.fp16.onnx`、約 185 MB) を先に試し、
  失敗したら Hugging Face の fp32 モデル (`wd-v1-4-convnext-tagger-v2.onnx`、約 370 MB) に
  フォールバックする。`selected_tags.csv` は Hugging Face から取得する。`.part` に書いて
  サイズを確認してから rename。`TAGGEDVIEWER_OFFLINE=1` で無効化、
  `TAGGEDVIEWER_FP16_MODEL_URL` / `TAGGEDVIEWER_MODEL_URL` (fp32) / `TAGGEDVIEWER_TAGS_URL`
  で差し替え可。モデルの読み込みとダウンロードは 1 回だけ
- タグのお気に入り / 非表示、タグ追加・削除、未タグに戻す、改名・統合、タググループ、
  スマートフォルダ、設定の読み書き、ライブラリのクリア
- 画像情報 (`image:getMetadata`)、タグのエクスポート / インポート、画像のコピー / 移動
  (`files:progress` と中止付き)、外部リンクを開く (`shell:openExternal`)
- プロンプトの索引化と FTS5 全文検索 (既存と同じ PNG の tEXt / iTXt 抽出、A1111 / ComfyUI /
  NovelAI、`prompt:index` / `prompt:getForImage` / `db:searchImagesByPrompt`、タグ条件・
  並び順・ページング対応)。ライブラリを開いて 6 秒後に裏で索引化し、`prompt:progress` を送る
- ファイル監視による自動同期 (`settings.watchEnabled`)。既存と同じくルートとサブフォルダの
  追加・差し替え (mtime 更新で再タグ付け)・削除を反映し、`scan:complete` を送る。隠しファイルと
  画像以外は無視。監視中に追加された画像のプロンプトは自動では索引化しない (既存版と同じく
  `prompt:index` か次回の起動で入る)。イベントのまとめ待ちは 2 秒 (既存の chokidar は
  安定待ち 1 秒 + flush 2 秒で約 3 秒)

## 残りの作業・制約 (2026-12-21)

- Shell サムネイルは Windows のみ (非 Windows は `image` クレートのデコード)
- コード署名は費用をかけない方針で見送り。NSIS 版は SmartScreen の警告が出る
- Microsoft Store (MSIX) は `tools/package-msix.ps1` で作り、2026-12-21 に 2.0.0.0 を提出済み。
  審査の結果待ち (手順は `docs/store.md` と `OWNER_TASKS.md`、マニフェストは
  `src-tauri/windows/msix/AppxManifest.xml`)
- 自動更新は GitHub Releases の `latest.json` と署名付き NSIS を前提に動く。秘密鍵は
  `temp/taggedviewer-updater.key` から CI の secret (`TAURI_SIGNING_PRIVATE_KEY`) に登録済み、
  公開鍵は `tauri.conf.json` の `plugins.updater.pubkey` に置く。Microsoft Store 版
  (`WindowsApps` 配下) では無効
- 実機での受け入れ試験は 2026-12-19 に OK。自動更新の実機確認 (次の版が必要) と
  並列化後の性能・メモリ再計測は未実施
- 本体構成 (`src-tauri/`、`ui/`) への移動と Electron 実装の撤去は 2026-12-21 に完了し、
  `main` へマージ済み

## Node の扱い

実行ファイルに Node は入らない。ビルド時にだけ Node (既存の Vite / React / Tailwind) を使い、
Tauri CLI は `cargo install tauri-cli` の Rust バイナリを使う。フロントのビルドも Rust だけで
完結させたい場合は `ui/` を別の方法でビルドする必要がある (未対応)。

## 構成

- `src/renderer/src`: 共有の React UI (ビルドは `ui/` の Vite が行う)
- `src/preload/ipc-channels.ts`: IPC チャンネルの許可リスト (`ipc-channels.test.ts` が Rust の `ipc.rs` と照合する)
- `ui/`: Vite の設定、エントリ、`shim.ts`、`media.ts`
  - `shim.ts`: 既存レンダラーが使う `window.electron.ipcRenderer` を Tauri の
    `invoke('ipc_invoke', { channel, args })` と `event.listen` に橋渡しする
  - `media.ts`: `media://...` の代わりに `http://media.localhost/...` を返す
  - Vite のプラグインが既存レンダラーの `lib/media` の import だけを `ui/media.ts` に差し替える
- `tools/make_fp16.py`: fp32 モデルを fp16 に変換するスクリプト (`onnxconverter_common`)
- `tools/package-msix.ps1`: release ビルドから Store 提出用の未署名 MSIX を作るスクリプト
  (Windows SDK の `makeappx` / `makepri`)
- `src-tauri/windows/msix/AppxManifest.xml`: MSIX のマニフェスト (identity は Partner Center の値)
- `src-tauri/`: Rust 側
  - `src/db.rs`: rusqlite (bundled) の接続、スキーマ作成、一覧・タグ・設定・同期・結果書き込み
  - `src/infer.rs`: モデルの探索・セッション生成・前処理・推論
  - `src/thumb.rs`: サムネイル生成とキャッシュ (`<userData>/thumbnails`)
  - `src/wic.rs`: Windows の Shell サムネイル取得とアンシャープ (Windows のみビルド)
  - `src/media.rs`: `media` プロトコル
  - `src/scan.rs`: ディレクトリ走査、同期、タグ付けキュー、サムネイル先読み
  - `src/prompt.rs`: PNG からのプロンプト抽出、索引化ループ (`prompt:progress`)
  - `src/watch.rs`: ファイル監視 (notify-debouncer-full) と差分の DB 反映
  - `src/ipc.rs`: 既存 IPC チャンネルの対応表 (`ipc_invoke` → `dispatch`。`AppState.app` は
  `Option<AppHandle>` で、単体テストでは `AppState::new_for_test` (app = None) で DB 系ハンドラを
  直接呼ぶ)
  - `src/main.rs`: Tauri の起動、単一インスタンス、プロトコル登録、Electron 版データの移行、
    起動時のライブラリを開く処理、終了時の DB クローズ

## 開発ビルド

開発中は `cargo tauri dev` を使う (デバッグビルド、Rust の変更は再ビルドして起動し直す)。
フロントは Vite のビルド結果 (`ui/dist`) を読むだけで、開発サーバーは使わない。

```bash
# 1. フロントをビルドする (ui/ や src/renderer/ を変えたときだけ)
npm run build:ui

# 2. 起動 (Rust を変えたら自動で再ビルドされる)
cd src-tauri && cargo tauri dev -- -- --library <ライブラリ>
```

- アプリへの引数は `-- --` の後ろに書く (`tauri dev -- [runnerArgs] -- [appArgs]`)。
  `--library` を省くと前回のライブラリかダイアログを使う。
  環境変数は `TAGGEDVIEWER_POC_MODELS=... cargo tauri dev -- --` のように前へ付ける。
- `tauri.conf.json` に `devUrl` が無いので、`cargo tauri dev` は内蔵の静的サーバー (ポート 1430) で
  `ui/dist` を配信する。
- 初回の `cargo tauri dev` は `target/debug/DirectML.dll` を ort-sys が用意する。無いと
  DirectML が使えず CPU に落ちるので、`cargo build` (dev) を一度通すと確実。
- フロントを書き換えたら `vite build` をやり直して、ウィンドウを再読み込みするか dev を再起動する。
- モデルを置かない場合はタグ付けキューは動かないが、一覧・サムネイル・監視の確認はできる。

## リリースビルド

前提: Rust (MSVC)、WebView2 Runtime、Node 22.12 以上 (フロントのビルドのみ)。

```bash
# 1. フロント
npm run build:ui

# 2. Tauri CLI (初回のみ)
cargo install tauri-cli --version 2.13.1 --locked

# 3. 一度 Rust をビルドして ort-sys が DirectML.dll を取得する
cd src-tauri && cargo build --release && cd ..

# 4. DirectML.dll をバンドル用にコピーする (gitignore 済み。resources はディレクトリごと
#    バンドルされるので、コピーしないとインストーラに入らない)
cp -L src-tauri/target/release/DirectML.dll src-tauri/resources/DirectML.dll

# 5. リリースビルド + NSIS インストーラ (自動更新の署名鍵を渡す)
cd src-tauri
TAURI_SIGNING_PRIVATE_KEY="$PWD/../temp/taggedviewer-updater.key" \
  cargo tauri build --bundles nsis
# 6. Microsoft Store 提出用の未署名 MSIX (Windows SDK の makeappx / makepri を使う)
cd .. && pwsh -NoProfile -File tools/package-msix.ps1
```

`target/release/bundle/nsis/TaggedViewer_2.0.0_x64-setup.exe` (と `.sig`) ができる。
MSIX は `target/release/bundle/msix/TaggedViewer_2.0.0.0_x64.msix` にできる
(Store が再署名するため未署名でよい。NSIS 版は未署名のため SmartScreen の警告が出る)。
インストーラが要らないときは `cd src-tauri && cargo build --release` だけでよい
(`target/release/taggedviewer.exe`)。

実行 (モデルは既存の `out/test-user-data/models` か `test_models` を環境変数で指定):

```bash
TAGGEDVIEWER_POC_MODELS=test_models \
  src-tauri/target/release/taggedviewer.exe --library <ライブラリ>
```

モデルは `TAGGEDVIEWER_POC_MODELS` → `<userData>/models` → カレントディレクトリ配下の
`out/test-user-data/models` / `test_models` の順に探す。ファイル名は fp32 が
`wd-v1-4-convnext-tagger-v2.onnx` か `model.onnx`、fp16 が
`wd-v1-4-convnext-tagger-v2.fp16.onnx` / `wd-v1-4-convnext-tagger-v2-fp16.onnx` /
`model.fp16.onnx` / `model-fp16.onnx`、タグが `selected_tags.csv` か `tags.csv`。

同じ場所に fp16 と fp32 の両方を置くのがおすすめ。DirectML が使えるときは fp16、
CPU に落ちたとき (または `TAGGEDVIEWER_POC_PROVIDER=cpu`) は fp32 を選ぶ。fp16 だけでも
動く (CPU では fp16 を読み込み時に fp32 に戻すので遅くなる)。fp16 ファイルは
`uv run --with onnx --with onnxconverter-common python tools/make_fp16.py <fp32.onnx> <出か所>/model-fp16.onnx`
で作れる。元の配布元に fp16 は無いため、変換済みモデルを GitHub Releases の事前リリース
`models-wd14-v1` に置いている (URL は `DEFAULT_FP16_MODEL_URL`)。**このリリースは必ず
事前リリースにする** (最新リリースにすると自動更新の `latest.json` が取れなくなる)。
初回ダウンロードは既定で fp16 の約 185 MB を先に試し、失敗時は fp32 の約 370 MB になる。

データの置き場所: `%APPDATA%\com.antigravity.taggedviewer` (`poc-state.json` と `thumbnails/`)。
初回起動時に Electron 版の `%APPDATA%\taggedviewer` (または `TaggedViewer`) から
`global-settings.json` と `models/` を一度だけコピーする (サムネイルは移さない)。
移行後は `.migrated-from-electron` が残り、2 回目はコピーしない。

セキュリティ: ウィンドウの CSP を `default-src 'self'` ベースにし、画像は `http://media.localhost` と
`data:` / `blob:` だけを許可する。リリースの exe に検証用ポートは入れない。E2E では
`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223` を付けて起動する。
単一インスタンス (`tauri-plugin-single-instance`) と、終了時の WAL チェックポイントを持つ。
開発時と `TAGGEDVIEWER_DEBUG=1` のときだけ stderr に詳細ログを出す。

計測用の環境変数 (通常は設定しない):

- `TAGGEDVIEWER_POC_PROVIDER=cpu`: DirectML を試さず CPU だけで動かす
- `TAGGEDVIEWER_POC_ORT_CONFIG=key=value,key=value`: ORT のセッション設定を足す
  (例: `session.use_env_allocators=0`)
- `TAGGEDVIEWER_POC_DEVICE_INIT=1`: `with_device_allocated_initializers` を付ける

各段階のメモリ (workingSet / peak / private) は stderr に `[Mem]` で出る。

## リリース手順

バージョンは `src-tauri/Cargo.toml`・`src-tauri/tauri.conf.json`・`package.json`・
`.github/workflows/release.yml` の `releaseBody` を揃える。

1. ローカルで `npm run test:unit`、`cd src-tauri && cargo test`、`cargo build --release`、
   `node tests/e2e.cjs` を通す
2. 上をコミットして `main` に push し、CI と Tauri の成功を確認する
3. 注釈付きタグ `v<版>` (例: `v2.0.1`) を `main` のコミットに作り、push する
   (`git tag -a v2.0.1 -m 2.0.1` のあと `git push origin v2.0.1`)。Release ワークフローが
   NSIS インストーラ・署名 `.sig`・
   `latest.json`・MSIX を作り、GitHub Release (`TaggedViewer v<版>`) と `latest.json` を公開する
4. `gh release view v<版>` と `https://github.com/rshkkngtm08/taggedviewer/releases/latest/download/latest.json`
   で、Release 本文・`version`・`notes`・資産 (NSIS / `.sig` / MSIX / `latest.json`) を確認する
5. Store 版は Release に添付された MSIX (または `tools/package-msix.ps1` の出力) を
   Partner Center にアップロードする (`docs/store.md`)

注意:

- Actions の Release を手動実行 (`workflow_dispatch`) した場合はビルドと artifact 保存だけで、
  タグも Release も作らない。公開はタグ push で行う
- Release 本文とアプリ内更新バナーの変更点は `release.yml` の `releaseBody` を使う
- 署名鍵は secret `TAURI_SIGNING_PRIVATE_KEY` (パスワードなし)。コード署名はしない方針で、
  NSIS 版は SmartScreen の警告が出る
- 相互に置き換えると自動更新の `latest.json` が取れなくなるので、モデルの fp16 ファイルを置く
  リリース `models-wd14-v1` は必ず事前リリースのままにする

## テスト

- 単体テスト (`prompt.rs` / `db.rs`):

```bash
cd src-tauri && cargo test
```

  メモリ内の SQLite を使い、実データやファイルを触らずに次を確かめる。
  - PNG の tEXt / iTXt の読み取り (壊れたファイル、IEND で終了、IDAT の扱い等)
  - プロンプト抽出 (A1111 の parameters、ComfyUI の prompt JSON、NovelAI の Comment、長さの切り詰め)
  - FTS クエリの変換、索引の保存と再試行、全文検索 (AND・カンマ区切り・negative / model / raw)、
    タグ条件との併用、ページング、`getForImage` の項目
  - 監視の差分反映 (追加・mtime 更新で processed=0・変化なしの再処理なし・削除で FTS とタグも消える・
    フォルダ削除時の配下検索)
  - サムネイルの枠収め (長辺を 256 に揃え、縦横比を保って切り抜かない) と
    キャッシュの上限による削除・キャッシュキーの画質差
  - 画像メタデータ (寸法・形式・サイズ・PNG テキスト)、タグバックアップの入出力、
    コピー / 移動 (連番・中止・移動元の記録)、モデルダウンロードの `.part` とサイズ確認、
    fp16 → fp32 の候補順、セッション候補 (DirectML → CPU、CPU 固定)、userData の移行
  - `media` プロトコルのパス変換と 403 / 404、Explorer 引数、外部 URL 検証
  - IPC (`dispatch`) : 設定の取得・保存、ライブラリの切替、タグの取得・フラグ・改名・統合・
    一括追加削除、タググループ、スマートフォルダ、再タグ付け、キュー再開、クリア、エラー系
    (`AppState::new_for_test` で app なしの状態を使う)

- E2E テスト (`tests/e2e.cjs`):

```bash
# 先に cargo build --release で exe を作っておく
node tests/e2e.cjs
# 実モデルでタグ付けまで確認する (先に test_models/ へモデルと tags.csv を置く)
E2E_REAL_MODEL=1 node tests/e2e.cjs
```

  OS の一時フォルダにテスト用ライブラリを作り、モデルを置かずに exe を起動して IPC で確認する
  (モデルが無いのでタグ付けはしない)。PNG は A1111 tEXt / iTXt、ComfyUI、NovelAI、テキスト無し、
  それに JPEG の 6 枚。プロンプト索引・抽出・検索 11 クエリ・タグ条件・ページング、
  アプリの版・メタデータ・コピー・サムネイルの枠収めと高画質、監視の追加・差し替え・削除・
  サブフォルダ追加・フォルダ削除・無視 (隠し/非画像)・`watchEnabled=false`、設定の永続化
  (再起動後)、単一インスタンス (2 重起動の終了と先のプロセスの継続) を確かめる。
  `E2E_REAL_MODEL=1` では `test_models/` の実モデルを使い、全画像のタグ付けと
  監視で差し替えた画像の再タグ付けまで確認する (通常 44 項目、実モデル 46 項目)。
  エラーが 1 つでもあれば終了コード 1。CDP の 9223 番ポートを使うので、実行中は他の
  taggedviewer.exe を閉じる。終了後に一時フォルダは削除される。

結果 (2026-12-19、このマシン): `cargo test` 40 件すべて成功、`cargo clippy --all-targets -- -D warnings`
成功、E2E は通常 44 項目・実モデル 46 項目すべて成功。2026-12-21 に `main` の CI
(`.github/workflows/tauri.yml` / `ci.yml`) でも成功した。

## 実測 (2026-12-18、Windows 11 / このマシン)

条件: `temp/poc-lib` (PNG 5 枚、1.0〜3.1 MB)、`test_models` の fp32 モデル、ORT 1.31 DirectML。
Electron 1.0.1 の値は既存の `docs/performance.md` (7,433 枚、ORT 1.23.2、DirectML) と
`dist/` の成果物から。

| 項目 | Electron 1.0.1 | Tauri PoC |
| :--- | ---: | ---: |
| インストーラ | 131,327,799 bytes (126 MB) | 17,410,544 bytes (16.6 MiB) |
| 展開後 (exe + DLL) | 397 MB | 53.3 MB (exe 34.7 MB + DirectML.dll 18.5 MB) |
| 起動 → ウィンドウ (ハンドル取得) | 384 ms (実データ) | 31〜105 ms |
| 起動 → 最初のサムネイル | 809 ms (実データ、キャッシュ空) | 575 / 617 / 715 ms (中央値 617 ms) |
| 5 枚のサムネイルが揃うまで | 1,074 ms (24 枚) | 624〜763 ms |
| サムネイル 1 枚 (生成時) | 7.3 ms (WIC + アンシャープ) | 8〜10 ms (Shell + アンシャープ、初回 47〜57 ms) |
| 推論 1 枚 (DirectML、前処理込み) | 401〜430 ms | 90〜130 ms (推論 65〜81 ms + デコード 17〜48 ms) |
| モデル生成 (初回のみ) | 6.7 秒 (CPU/Python の参考値) | 1.6〜5.7 秒 |
| メモリ (プロセスツリーのワーキングセット) | 未計測 (CPU ワーカー単体の RSS は 441.7→582.6 MB、ピーク 821.9 MB) | アイドル 435 MB (main 60 + WebView2 約 375) / 推論後 1,050〜1,082 MB (main 657〜661 + WebView2 約 390〜410) |

- サイズは DirectML.dll を同梱し、モデルは同梱しない (既存と同じく初回に取得する前提)。
  WebView2 Runtime は OS 側 (Windows 11 は標準)。配布物 (インストーラ) のサイズは
  モデルを同梱しないので fp16 でも変わらない。
- fp16 モデルを採用すると、初回ダウンロードのモデルサイズが 370 MB → 185 MB (約半分) に
  なる。元の配布元 (`SmilingWolf/wd-v1-4-convnext-tagger-v2`) に fp16 は無いので、
  実配布では変換済みモデルの置き場所 (GitHub Releases か自前の HF リポジトリなど) を
  用意する必要がある。
- 起動と推論は速い。推論の差は ORT のバージョン差 (1.23.2 → 1.31) と Rust 側の扱いの差を
  含むため、PoC ではどちらが効いているかは切り分けていない。
- サムネイルは Shell サムネイル API + アンシャープを移植した。1 枚 8〜10 ms (初回のみ
  COM・Shell の準備で 47〜57 ms) で、Electron の 7.3 ms とほぼ同等。
- メモリは PoC の main プロセスが推論後に 60 → 661 MB まで増える。内訳は下の
  「main プロセスのメモリ内訳と fp16」を参照。
- Electron 版のアプリ全体のメモリはこの環境で取り直せなかった (隔離した userData で同じ
  5 枚を処理させたが、ワーカーが 60 秒たってもタグ付けを完了しなかった)。表の Electron の
  値は CPU ワーカー単体の RSS で、アプリ全体ではない。
- WebView2 の合計は 6 プロセスで約 390〜410 MB。移行するならメモリは要調整。
- 起動時間は画像枚数とキャッシュ条件が Electron の実測と違うため、同程度の参考値。
- 上の表は fp32 + DirectML の値。fp16 モデルも置くと既定では fp16 + DirectML になる
  (推論 31〜41 ms、main 481〜501 MB。下の比較表を参照)。

### main プロセスのメモリ内訳と fp16 (2026-12-18)

条件: 同上 (PNG 5 枚、ORT 1.31)。main プロセスの working set / private bytes (コミット) を
各段階で記録 (`GetProcessMemoryInfo`、`[Mem]` ログ)。fp16 モデルは既存の手順
(`temp/quant/quantize.py` と同じ `onnxconverter_common` の `keep_io_types=True`) で作成した
185.1 MB のファイルを使った。

fp32 + DirectML の段階ごとの値 (MB):

| 段階 | working set | private bytes |
| :--- | ---: | ---: |
| 起動直後 (キュー開始) | 29〜33 | 7〜8 |
| セッション生成前 | 42〜46 | 16〜17 |
| セッション生成後 (推論前) | 652〜656 | 1,018〜1,024 |
| 5 枚推論後 | 657〜661 (ピーク 675〜679) | 1,285〜1,291 |

- 増えるのはセッション生成 (モデル読み込み) の時点。推論 5 枚で増えるのは working set が
  +5〜10 MB だけで、private bytes は +265 MB 増えるが常駐にはほぼ乗らない。
- ORT の `session.use_env_allocators=0`、`session.enable_mem_pattern=0`、両方、
  `with_device_allocated_initializers` はどれも値を変えなかった。

モデルと実行先ごとの比較 (main プロセス、MB):

| 構成 | セッション生成後 WS (private) | 5 枚推論後 WS (ピーク) | 推論 1 枚 | タグ一致 (Jaccard) |
| :--- | ---: | ---: | ---: | ---: |
| fp32 + DirectML (現行) | 652〜656 (1,018〜1,024) | 657〜661 (675〜679) | 65〜81 ms | 基準 |
| fp16 + DirectML | 475〜496 (665〜670) | 481〜501 (502〜523) | 31〜41 ms | 0.750〜1.000 (平均 0.910、68 枚) |
| fp32 + CPU | 428〜432 (400〜401) | 653〜657 (808〜812) | 277〜321 ms | 1.000 |
| fp16 + CPU | 435〜439 (407〜409) | 676〜688 (815〜820) | 285〜347 ms | 1.000 |

- CPU のセッション生成後 428 MB がモデル (370 MB) + ORT 本体。DirectML は同じ時点で
  さらに +224 MB WS / +620 MB private を足す (デバイス側の重みの複製と作業領域)。
  CPU では推論時に working set が +225 MB 増える (arena) が、DirectML はモデル読み込み時に
  確保するため、最終の working set はどちらも約 660 MB になる。
- fp16 + CPU は出力が fp32 と完全一致 (1.000) だが、読み込み時に fp32 へ戻るため
  メモリも速度も変わらない (既存の `docs/performance.md` と同じ結果)。
- fp16 + DirectML は fp16 のまま GPU で計算するため、main の working set が約 660 → 482 MB
  (−175 MB、ピーク 675 → 503 MB)、private bytes が約 1,290 → 801 MB (−485 MB)、
  推論が 65〜81 → 31〜41 ms (約 2 倍速) になる。モデル読み込みは 1.8〜2.4 秒。
  ただしタグは fp32 と完全には一致しない (下の「fp16 + DirectML のタグ差分」を参照)。
- fp16 + DirectML にすると、WebView2 (約 390〜410 MB) を含む合計は約 870〜910 MB
  (fp32 は約 1,050〜1,080 MB)。

### fp16 + DirectML のタグ差分 (68 枚、2026-12-18)

fp32 + DirectML のタグ (しきい値 0.35) と比べた。評価セットは 68 枚:

- 既存の `testimage` 5 枚
- 既存 5 枚の変換 15 枚 (左右反転 / 中央 80% の切り抜き / 明るさ・コントラスト・彩度の変更)
- Openverse の CC0 画像 48 枚 (アニメ・イラスト・風景などの検索語、最大 1024 px の JPEG)

| グループ | 枚数 | 平均 Jaccard | 中央値 | 最小 | 完全一致 | fp32 の平均タグ数 | fp16 の平均タグ数 |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 既存 5 枚 | 5 | 0.926 | 0.931 | 0.875 | 1 (20.0%) | 25.8 | 27.4 |
| 変換 15 枚 | 15 | 0.911 | 0.923 | 0.815 | 2 (13.3%) | 26.6 | 28.2 |
| CC0 48 枚 | 48 | 0.908 | 0.915 | 0.750 | 9 (18.8%) | 17.6 | 18.3 |
| **全体** | **68** | **0.910** | **0.922** | **0.750** | **12 (17.6%)** | **20.2** | **21.1** |

- 内訳: 完全一致 12 枚、0.95 以上 (不一致) 8 枚、0.8〜0.95 45 枚、0.8 未満 3 枚。56/68 枚で
  タグが変わった。追加 97 個 / 削除 31 個で、fp16 のほうがタグを足す傾向がある。
- 一番差が大きい例: CC0 の `cc0-027` (0.750、6 → 8 個、`english_text` と
  `science_fiction` が追加)、`cc0-017` (0.760、19 → 25 個、6 個追加)、
  `cc0-030` (0.778、`science_fiction` 追加・`standing` 削除)。
- 再現性と実行先の切り分け (同じ 68 枚): fp16 + DirectML の 2 回実行どうしは 1.000、
  fp32 の DirectML と CPU は 1.000、fp32 + DirectML と fp16 + CPU も 1.000。
  fp16 + DirectML と fp16 + CPU の差は 0.910。差は fp16 の計算を GPU (DirectML) で
  行ったときだけに出る。

### プロンプト検索とファイル監視の確認 (2026-12-18)

既存の Electron 1.0.1 と同じライブラリ DB のコピーを使い、同じ IPC を呼んで結果を比べた。

- プロンプト検索: テスト用 PNG 7 枚 (A1111 の tEXt / iTXt、ComfyUI、NovelAI、テキスト無しの PNG、
  JPG、既存の `testimage` にプロンプトが入っていた 1 枚)。PoC と Electron で次がすべて一致:
  - `prompt:index` の結果 (indexed=7、failed=0)
  - `prompt:getForImage` の prompt / negative / model / seed
  - `db:searchImagesByPrompt` 12 クエリ (AND、カンマ区切り、モデル名、ヒット無し、記号のみ等)
    の件数とファイル
  - タグ条件 (`all`) との併用、limit / offset のページング
- ファイル監視: `settings:set { watchEnabled: true }` のあと、ファイルを追加・差し替え・削除して
  `db:getImages` と検索結果を比べた。PoC と Electron で同じ結果:
  - 追加: 約 2.1 秒 (PoC) / 約 3.2 秒 (Electron) で件数に反映、タグ付けキューが動く
  - 差し替え: mtime が変わり `processed=0` に戻って再タグ付け
  - 削除: DB から消え、プロンプト検索からも消える (サブフォルダごとの削除も同じ)
  - サブフォルダへの追加も反映
  - 隠しファイル・テキスト・隠しフォルダは無視 (`scan:complete` も増えない)
  - `watchEnabled: false` にすると反映されない
- `prompt:index` は `ipc_invoke` を非同期コマンドにして別スレッドで索引を実行し、
  完了結果だけを返す。3000 枚 (プロンプト付き PNG のハードリンク) で 17.4 秒かかる
  索引中に `db:getImageCount` を 1318 回呼び、平均 2.4 ms、p95 3.3 ms、最大 9.1 ms だった。
  進捗は `prompt:progress` が 87 回送られ、最後に `{ current: 0, total: 0 }` で終わる。
- この環境では Electron のタグ付けワーカーが完了しなかったため、タグ付け完了後の値の比較は
  PoC だけで行った (Electron の DB 反映と監視動作は上記のとおり一致)。
