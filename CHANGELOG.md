# CHANGELOG

## Unreleased

### 変更

- リポジトリ構成を `src-tauri/`・`ui/` に整理し、Electron 実装と依存を撤去した。共有 UI は
  `src/renderer/src`、IPC チャンネル定義は `src/preload/ipc-channels.ts` に残す
- フロントの依存を更新した (Vite 8、`@vitejs/plugin-react` 6、Vitest 4.1、i18next 27、
  postcss 8.5)。Node.js 22.12 以上が必要になり、`ui/vite.config.mts` と `moduleResolution: Bundler`
  に合わせた

## 2.0.0 - 2026-12-21

### 変更

- デスクトップシェルを Electron から Tauri 2 (Rust) へ置き換えた。Rust 実装は `poc/tauri/` に
  あり、既存のライブラリ DB (スキーマ v1) と React UI をそのまま使う。NSIS インストーラは
  18,691,266 bytes (1.0.1 は 126 MB)、初回のモデル取得は fp16 優先で約 185 MB。
  構成の移行 (`poc/tauri` → 本体、Electron 実装の撤去) は別途行う
- アプリの名前・版・識別子を `TaggedViewer` / `2.0.0` / `com.antigravity.taggedviewer` にした。
  データ置き場所は `%APPDATA%\com.antigravity.taggedviewer` になり、初回起動時に Electron 版の
  前回ライブラリ (`global-settings.json`) とモデル (`models/`) を一度だけ引き継ぐ
- ウィンドウの CSP を `default-src 'self'` ベースにし、検証用のリモートデバッグポートを
  リリースの exe から外した (E2E は環境変数で付ける)
- 単一インスタンス化と、終了時の WAL チェックポイントを追加した。詳細ログは開発時と
  `TAGGEDVIEWER_DEBUG=1` のときだけ出す

### 追加

- モデルが無いときのダウンロード (Hugging Face から fp32 モデルと `selected_tags.csv`。`.part`
  に書いてサイズを確かめてから rename)、`threadCount` 本での並列タグ付け、サムネイルの
  `thumbnailQuality = high` と 512MB 上限の LRU キャッシュ削除
- `image:getMetadata`、`db:exportTags` / `db:importTags`、`images:fileOperation` (コピー / 移動・
  中止・進捗)、`shell:openExternal` を Rust 側に実装した。`media` のサムネイル応答は
  `Cache-Control: no-store` にし、画質設定や画像の差し替えで古いサムネイルを返さない
- 一覧から Explorer などへファイルをドラッグして取り出せるようにした (`drag` crate の OLE ドラッグ)
- 自動更新 (`app:checkForUpdates` / `app:downloadUpdate` / `app:installUpdate`) を
  Tauri updater で実装した。GitHub Releases の `latest.json` と署名付き NSIS を使い、
  Microsoft Store 版と `TAGGEDVIEWER_OFFLINE=1` では無効。進捗と完了を既存のイベントで送る
- サードパーティライセンス表記 (`THIRD_PARTY_NOTICES.md`) を同梱し、Windows の Rust テスト・
  ビルド・E2E を回す GitHub Actions (`.github/workflows/tauri.yml`) を追加した
- リリース CI を Tauri の NSIS ビルド・署名・`latest.json` 公開に更新した。ウィンドウの権限を
  イベント購読だけに絞り、`shell:showItemInFolder` は登録済みパスで引用符・制御文字を含まない
  ものだけを開くようにした
- 推論の候補順 (DirectML → CPU) とモデル探索、失敗画像の再試行を単体テストで固定し、E2E に
  設定の永続化と単一インスタンスの確認を追加した
- IPC のチャンネル処理を `dispatch` に分け、画面が無い単体テスト用の状態でも呼べるようにした。
  設定の取得・保存、ライブラリの切替、タグの取得・フラグ・改名・統合・一括追加削除、
  タググループ、スマートフォルダ、再タグ付け、クリア、エラー系の IPC 単体テストを追加した
- 初回モデル取得で GitHub Releases (`models-wd14-v1`、事前リリース) の fp16 モデルを先に試し、
  失敗時は Hugging Face の fp32 にフォールバックするようにした。`TAGGEDVIEWER_FP16_MODEL_URL`
  で差し替え可
- Microsoft Store 提出用の未署名 MSIX を作る `poc/tauri/tools/package-msix.ps1` と
  `windows/msix/AppxManifest.xml` を追加し、リリース CI で作成・保存・タグ時は Release 添付に
  対応。E2E は `E2E_REAL_MODEL=1` で実モデルのタグ付けまで確認する (46 項目)

### 修正

- サムネイルが縦横比を無視して 256x256 に引き伸ばされ、画像が潰れていたのを直した。
  長い辺を 256px とし、縦横比を保ったまま正方形の枠に収める (fast は Shell の結果を、
  high はデコード結果を同じ規則で縮小する。中央の切り抜きはしない)
- ドキュメント (`README.md`・`docs/architecture.md`・`docs/pitfalls.md`・`AGENTS.md`) を
  Tauri 版の構成に合わせた

## 2026-12-10

### 配布

- 配布サイズ削減を入れた 1.0.1 を `v1.0.1` として公開した。タグは 2026-12-08 のビルドを
  指していたため、同じ版番号のまま現在の `main` へ付け直した。インストーラは 188 → 126 MB、
  `.appx` は 639 → 180 MB
- Microsoft Store には 1.0.1.0 を申請した。`runFullTrust` (制限付き機能) の申請理由と
  パッケージの作り方は `docs/store.md` に残した
- リリース workflow で `v1.0.1` の資産が更新されなかった。electron-builder の既定が draft
  のため、既にある公開済みリリースには「existing type not compatible」でアップロードが
  全部スキップされていた。`publish.releaseType: release` を設定し、`tests/packaging.test.ts`
  で固定した。インストーラ 188 → 126 MB の資産差し替えはこの設定のあとにやり直した

## 2026-12-08

### 改善

- 設定の「アプリ情報」に「使い方マニュアル」を追加し、既定のブラウザで GitHub Pages の
  マニュアルを開けるようにした
- オンデマンド表示と先読みのサムネイル生成を 1 本のマップにまとめ、同じ画像を同時に
  要求しても 1 回しか生成しないようにした (1 画面目は両方が同じ画像を作りうる)

### 計測

- 登録直後のサムネイル先読みを、実ライブラリの 120 枚を取り込んで A/B した。タグ付け速度の
  差は中央値 +0.5% (別セッション +1.9%) で 5% 未満。1 画面目の表示は実行ごとの振れ
  (±400 ms) に埋もれ、再現性のある差は出なかった。同じビルドで先読みだけを止める
  `TAGGEDVIEWER_DISABLE_IMPORT_WARM=1` と `bench/import-warm.spec.ts` を追加した
- 2 画面目以降へスクロールしたときのデコード待ちも測ったが、差は出なかった (2 画面目
  235.9 / 232.1 ms、2〜5 画面目の合計 546.6 / 503.2 ms)。`thumbs:prefetch` が表示範囲の
  60 枚先まで 250 ms のデバウンスで温めるため、通常のスクロールでは先読みと重なる

### 変更

- バージョンを 1.0.1 に上げた。中身は登録直後のサムネイル先読みと、サムネイルの
  キャッシュキーへの画質設定の追加。DB スキーマ・IPC チャンネルは変えていないので、
  既存のライブラリはそのまま使える。MSIX の Major が 0 にできない制約は 1 系なので満たす

### 計測

- WD14 モデル (ConvNeXt v2, 370 MB) の量子化を試した。fp16 は 185 MB でタグ・スコアが
  完全一致 (CPU の推論は +11%、実行時メモリは不変)、int8 は動的が 7 倍遅く、静的は
  タグ集合が Jaccard 0.50〜0.67 まで崩れた。fp16 でも削減できるのは実ファイルだけで、
  CPU の速度を払う形になるため**見送り**。結果と手順は `docs/performance.md`

### 配布

- 配布パッケージから、テスト・ベンチ専用の WD14 モデルキャッシュ (`out/test-user-data`、
  372 MB) と Windows x64 以外のネイティブバイナリ (onnxruntime の darwin / linux /
  win32-arm64、約 190 MB、better-sqlite3 の他 OS の prebuilds とビルド用ソース) を外した。
  Electron の locales は `electronLanguages: [ja, en]` で 3 個 (en-US / en-GB / ja) に絞り、
  レンダラー専用の依存 (react 系・i18next・lucide-react) は Vite がバンドル済みなので
  `devDependencies` へ移した。NSIS 版が 189 MB → 126 MB、展開後が 1,048 MB → 397 MB、
  `app.asar` が 399 MB → 4.6 MB。モデルの初回ダウンロード・タグ付け・DB の動作は変えていない
  (DirectML を含む win32-x64 の onnxruntime はそのまま同梱している)
- NSIS 版の 1.0.1 を実機にインストールし、起動と 1 枚のタグ付けまで通ることを確認した
  (2026-12-10)。モデルの初回ダウンロードも通常どおり動く
- `tests/packaging.test.ts` に、モデルキャッシュ・他プラットフォームのバイナリ・locales・
  レンダラー依存の配置を固定するテストを足した

## 2026-12-07

### 改善

- 新規・更新された画像のサムネイルを、DB 登録直後に先読みするようにした。初見のスクロールで
  1 画面分 (200〜300 ms) 待たされるのがなくなる。タグ付けとは別に裏で動き、失敗しても
  登録・タグ付けは止めない。キャッシュが上限の 80% を超えているときは生成せず、
  ライブラリ切替時は打ち切る
- サムネイルのキャッシュキーに画質設定 (`fast` / `high`) を含めた。設定を切り替えると
  古い画質のサムネイルを返さず、作り直す

## 2026-12-06

### 改善

- Microsoft Store (MSIX) 版では `electron-updater` を使わないようにした。MSIX として起動すると
  `process.windowsStore` が true になるので、そのときは自動更新の購読と起動時の確認を行わない。
  設定画面の「ソフトウェアアップデート」は確認ボタンの代わりに「更新は Microsoft Store から
  配信されます。」と出す。判定は `src/main/distribution.ts` の `isStoreManaged`

### 追加

- MIT ライセンスの本文 (`LICENSE`) を追加した。README と `package.json` は以前から MIT と
  書いていたがライセンス本文が無く、GitHub もライセンス未検出だった。著作権者は `author` と
  揃え、表記の一致を `tests/license.test.ts` で固定した
- Microsoft Store 版のパッケージを作れるようにした。`electron-builder.yml` に `appx` ターゲット
  (Partner Center の identity、表示名、en-US / ja-JP) を足し、`npm run dist:store` で署名なしの
  `.appx` を作る。Store が再署名するので証明書は要らない。`appx` の値は YAML から直接読まれる
  (`${env.X}` のマクロは効かない) ため identity は直書きし、`tests/packaging.test.ts` で固定した。
  通常の `npm run dist` は NSIS のまま
- Microsoft Store 提出用のプライバシーポリシー (`docs/privacy-policy.md`) を追加した。
  画像・タグ・パスは収集せず、通信はモデルのダウンロード (Hugging Face) と更新の確認
  (GitHub、Store 版を除く) だけであることを日英で記載した
- タグ・お気に入りのエクスポート / インポートを追加した。設定の「ライブラリ」にある
  「エクスポート」で、タグの名前・お気に入り・非表示と画像ごとのタグを JSON に書き出す。
  DB を作り直したあとに「インポート」で読み込むと、同じパスの画像にタグを付け直し、
  お気に入り / 非表示も戻す。今のライブラリに無い画像は枚数だけ数えて飛ばす。同じファイルを
  2 回読み込んでも関連は増えない

### 改善

- スキーマを `PRAGMA user_version` の連番マイグレーションにした。`initSchema` は未適用の
  マイグレーションだけを番号順に流し、適用後にバージョンを記録する。既存のライブラリ
  (バージョン 0) は起動時にそのまま最新へ移行し、アプリより新しいバージョンの DB は触らない。
  旧 DB からの列補完・データ保持と、再実行が無害なことをテストで固定した
- 推論ワーカーとレンダラーの IPC 境界から `any` を外した。`wd14.ts` は `UtilityProcess` と
  `child_process` の共通部分だけを使い、ワーカーから届くメッセージは `unknown` として形を
  確かめてから読む。`worker-app.ts` は親ポート・ONNX / sharp の型を明示する。レンダラーは
  更新情報と画像メタデータを `src/shared/types.ts` の `UpdateInfo` / `ImageMetadataInfo` で
  受け取り、`lib/ipc.ts` の `on` は購読側の型をそのまま推論する
- `scan:start` が任意のパスを走査していたのをやめた。走査してよいのは開いているライブラリの
  内側だけで、それ以外はエラーにする。ライブラリ外のフォルダを DB に登録しない
- レンダラーへ `ipcRenderer` 全体を公開するのをやめ、preload は `src/preload/ipc-channels.ts`
  の許可リストにあるチャンネルだけを中継するようにした。ウィンドウは `sandbox: true` で動かす。
  CSP の `img-src` から `https:` と `file:` を外した (画像は `media://` と `data:` だけ)
- `any` を残りの境界から外した。DB 層は接続 (`SqliteDatabase`) と `prepare` 済みステートメント
  (`SqliteStatement`) に型を付け、行は `get` / `all` が `unknown` を返すので呼び出し側で確かめる。
  `media-allow` は判定に使う口だけの構造的な型にした (`sync` の進捗通知も同じ)。サムネイルの
  ワーカーは、届いたメッセージを `unknown` として形を確かめてから読む。`process-errors.ts` と
  `ImageGrid` のコンテナ (`forwardRef`) も型付きにした
- E2E を CI に載せた。Ubuntu ランナーに `e2e` ジョブを足し、Xvfb 上でビルド済みのアプリを
  起動して 3 本 (画像読込・手動同期・お気に入り) を回す。Linux では Chromium のサンドボックスを
  無効にして起動する (Ubuntu 24.04 の非特権ユーザー名前空間の制限)。失敗時は Playwright の
  レポートを artifact に残す。`npm ci` の postinstall が better-sqlite3 を Electron 向けに
  組み直すため、Playwright のワーカー用に `npm rebuild better-sqlite3` で戻す
- CI と開発環境の Node を 22 に上げた。`better-sqlite3` 13 が Node 22 以上を要求しており、
  Node 20 では Playwright のワーカーで SIGSEGV していた (`engines` も `>=22` にした)
- `RUN_INTEGRITY=1` のテストを週次で回す `Integrity` workflow を追加した (windows-2022、
  `workflow_dispatch` でも手動実行できる)。実モデルとビルド成果物を使う
  `src/main/integrity.test.ts` を、既定の CI とは別にここだけで回す。モデル (約 1.3 GB) は
  Actions のキャッシュに載せ、初回だけダウンロードする。検証用の画像 (`testimage/sfw.png`)
  を追跡し、前提 (画像・Electron のバイナリ・ビルド成果物) が無いときは黙って通さず失敗するようにした。
  GPU (DirectML / CUDA) で ONNX セッションを作れない環境では CPU で作り直すようにした
  (`src/main/inference-session.ts`)。GPU の無い CI・リモートデスクトップでも推論が止まらない
- 一覧のセルと Lightbox のタグを、キーボードとスクリーンリーダーで操作できるようにした。
  グリッドのセルはクリックする `div` をやめて `button` にし、ファイル名をアクセシブル名にして
  選択中は `aria-pressed` で伝える。Lightbox のタグは、タグ名のボタンの中にお気に入りの `div` を
  置くのをやめ、タグ名とお気に入りを別々のボタンとして並べた

### 修正

- `media://` の URL から POSIX の絶対パスを組み立て直すのを直した。`media:///tmp/a.png` は
  URL の正規化でホストが `tmp` になるため、ホストを捨てると `/tmp` が落ちて 404 になっていた。
  解決は `mediaPathFromUrl` に切り出した。`normalizeMediaFilePath` がホスト OS の `path` を
  使っていたのも、渡された platform の実装を使うようにした

### 変更

- バージョンを 1.0.0 に上げた。Microsoft Store は MSIX の Major が 0 のパッケージを
  受け付けないため、Store 版は 1.0.0 で作る。GitHub Releases の NSIS 版も 1.0.0 になる

## 2026-12-05

### 修正

- 初回起動の「スキャンするフォルダを選択」が動かなかったのを直した。ライブラリ未接続ならその
  フォルダをライブラリとして開き、開いた直後に 1 回スキャンする。開いているライブラリと別の
  フォルダを選んだときは、今のライブラリへ登録せず切り替える
- タグ付けの進捗で一覧が 2 秒ごとに先頭ページへ戻るのをやめた。進捗中はタグの件数だけ更新し、
  一覧は `scan:complete` で読み直すので、読み込み済みのページと Lightbox / スライドショーの
  位置が保たれる
- タググループの保存に失敗したとき (同名グループなど) は、モーダルを閉じずにエラーを表示する
- タグの統合・改名が IPC エラーで失敗しても、エラーを表示して操作を続けられるようにした
- スマートフォルダの削除に確認ダイアログを入れた
- コピー先の存在確認とコピーの間に同名ファイルができても上書きしないようにした
  (`COPYFILE_EXCL` で連番へ逃げる)
- ライブラリを切り替えたあとの手動スキャンが最初のバッチで止まっていたのを直した。中断は実行
  ごとのトークンで判定し、前のスキャンの中断を引き継がない
- 画像を差し替えても更新日時が古いままで、再タグ付けもされなかったのを直した。mtime が
  変わった行を更新して未処理に戻し、watcher の `change` も拾う
- ランダム順で続きを読み込むと重複・欠落していたのを直した。シードごとの順位表 (一時
  テーブル) を 1 回だけ作り、ページをまたいでも同じ順序で返す
- スライドショーの情報パネルに出る寸法・形式・サイズが常に空だったのを直した。sharp の
  metadata とファイルサイズから返し、プロンプトが無い画像でも表示する
- 推論の失敗が「タグ 0 件の成功」として保存され、二度と再試行されなかったのを直した。
  ワーカーの `error` を reject として返し、失敗した画像は未処理のまま残す
- 推論がハングするとキューが止まったままになるのを直した。リクエストごとに 2 分で
  タイムアウトし、ワーカーを作り直す
- 初回の並列タグ付けでモデルを二重にロードしていたのを直した。ロード中の Promise を共有する
- モデル DL の途中ファイルが完成扱いになるのをやめた。`.part` へ書いてサイズを確かめてから
  保存先へ rename する
- キュー停止・ライブラリ切替の競合を直した。停止は実行の終了を待ち、世代が変わった実行の
  結果は保存しない
- ファイル名に `#` や `%` を含む画像が開けなかったのを直した。`mediaUrl` がパスを
  セグメント単位でエンコードする
- ライブラリ同期のクリーンアップが `D:\images_old` のような兄弟ディレクトリまで対象に
  していたのを直した。区切り文字まで含めて照合する
- 選択が多いときのコピー / 移動で SQL の変数上限に当たらないよう、ID を 500 件ずつ引く
- `db:clear` がタググループとスマートフォルダを残していたのを直した (両方消す)
- 外部キーを `PRAGMA foreign_keys` で明示し、CASCADE をテストで固定した
- 設定の 1 値が壊れても `settings:get` が落ちないよう、キーごとに既定値へ戻す
- 描画中の例外で画面が真っ白にならないよう、`ErrorBoundary` が案内と再読み込みを出す
- メインの未処理の拒否・例外をログに残す（`process-errors.ts`）
- 「未タグに戻す」は対象枚数を出して確認してから実行する
- 名前順がフルパス順で、階層のあるライブラリで表示と並びが一致しなかったのを直した。
  ファイル名で並べ、同名はフルパスで順を決める
- スライドショーのランダム再生で、続きを読み込むたびにシャッフルが引き直され、再生済みの
  画像がまた出ていたのを直した。履歴を保ち、増えた画像だけを後ろに足す
- 画像を切り替えた直後に、前の画像のメタデータを表示しないようにした
- `global-settings.json` は tmp → rename で書き、壊れていても既定値で起動する
- `image:getMetadata` とドラッグ開始は、開いているライブラリの登録済み画像だけを受け付ける
- 未使用の `images.hash` 列を削除（既存のライブラリには残るが無害）
- E2E のライブラリ切替が、削除した `lib:switch` を呼んでいたのを `lib:open` に直した

### 追加

- タグの絞り込みに NOT / OR を追加した。サイドバーの AND / OR / NOT で、クリックしたタグを
  「すべて含む」「どれか含む」「含まない」のどれに入れるか選べる。プロンプト検索中も同じ条件で
  絞る
- タグの統合・改名を追加した。サイドバーのタグ見出しから管理モーダルを開き、統合するとリンク・
  タググループの所属・お気に入り / 非表示の設定を引き継いで元のタグを削除する。絞り込み中の
  タグを統合・改名したときは、条件側の名前も追従する
- スマートフォルダ (タグ条件の保存) を追加した。サイドバーの「現在の条件を保存」で名前を付け、
  クリックで適用、ホバーで削除できる
- 選択画像をフォルダへコピー / 移動できるようにした。移動は確認ダイアログの後、元ファイルを消
  して DB からも外す。移動先に同名があれば連番を付けて上書きしない。別ボリュームへはコピー
  してから削除する
- Ctrl / Cmd + A で一覧全体を選択できるようにした
- スライドショーに位置表示 (現在 / 総数)、前後画像の先読み、キーボード操作のヘルプ (`?`)、
  矢印ボタンのラベルを追加した。再生間隔・ループ・シャッフルは設定に保存し、次回も使う

### 改善

- `tsconfig.json` の型チェック対象を `tests/` と `bench/` まで広げた。`@renderer/*` の
  path も Vite の alias (`src/renderer/src`) に合わせた。対象外だったテストで見つかった
  `vi` の未 import と `{}` のインデックスを直した
- `ipc.ts` (656 行) を `src/main/ipc/` のドメイン別ハンドラ (`library` / `images` / tags /
  prompts / settings / app) に分割した。共有するウィンドウ・後片付け・自動同期は
  `IpcContext` で渡し、ハンドラの挙動は変えていない
- `db/queries.ts` (1,051 行) をドメイン別モジュール (`db/queries/` の library / tags /
  prompts / settings / tag-groups / smart-folders / maintenance / order / tag-filter /
  image-page) に分割した。`queries.ts` は再 export だけになり、呼び出し側は変えていない。
  DB 行の `as any` も明示的な型に置き換えた
- 未使用の IPC を削除した (`lib:switch`, `lib:getRecent`, `lib:cleanup`, `db:resetProcessed`,
  `db:getImagesByTags`, `db:maintenance:fixDates`)。ライブラリの切替は `lib:open` にパスを渡す
- CI とリリース CI の依存インストールを `npm ci` に変え、lint / typecheck の二重実行をやめた。
  ロックファイルとのズレを検出できる
- `package.json` の説明・author・license・engines を実態に合わせた
- 実行されない `it.skip` を `integrity.test.ts` から削除した
- docs と README を現行の実装に合わせた (タグの AND / OR / NOT、プロンプト検索との併用、
  LIKE の `ESCAPE '!'`、サムネイルのキー、OS のサムネイル生成)
- プロンプト検索とタグ絞り込みを併用できるようにした。検索中も選択中のタグを条件に加え、
  プロンプトの語とタグの両方を満たす画像だけを返す (複数タグは AND)。件数表示も絞り込み後の
  値になる
- `media://` のたびに DB を引いていたのをやめた。許可したパスを覚えておき、ライブラリ切替で
  捨てる。存在確認とサムネイルのキーは 1 回の `stat` で兼ねる
- サムネイルのキャッシュキーに元画像のサイズと mtime を足した。差し替えた画像に古い
  サムネイルを返さない。書き込みは一時ファイル → rename にし、同じ画像の同時要求は生成 1 回に
  まとめる
- 未処理画像を全件メモリへ載せるのをやめ、200 件ずつ取ってタグ付けする
- サイドバーのタグ分類 (お気に入り / その他) を `useMemo` にした。10,000 タグでも
  レンダーのたびに全件 filter しない
- スキャンの `stat` 並列を、階層ごとの掛け算からスキャン全体で 32 件のリミッタに変えた。
  深いツリーでも数百件のファイルを同時に開かない
- タググループの取得を 1 クエリにまとめた。グループ数だけクエリを投げない
- メタデータ取得で画像全体を読むのをやめた。PNG はチャンクを先頭から必要な分だけ読み、
  プロンプト探索も先頭 256 KB に限る
- 未絞り込みの初回も、一覧クエリの `COUNT(*) OVER ()` で総件数を返すようにした。
  `db:getImages` が `{ images, total }` を返し、件数用の 2 往復目がなくなる
- プロンプト索引が PNG 以外を読まないようにした (空として索引化はする)。進捗の IPC は
  200ms に間引く
- 未索引の取得を ID カーソル + `NOT EXISTS` にした。バッチごとに images を先頭から
  全走査しない
- タググループ編集モーダルのタグ一覧を仮想化した。10,000 タグでも開いた分だけ描画する
- 選択画像のコピー / 移動を 4 並列にし、進捗 (`files:progress`) と中止
  (`images:cancelFileOperation`) を入れた。選択バーに「処理中 n / total」と中止ボタンを出す

## 2026-12-04

### 移行

- リポジトリを `https://github.com/rshkkngtm08/taggedviewer` へ移した。`electron-builder.yml` の
  publish 先 (`owner`) と、更新確認に使う GitHub API
  (`api.github.com/repos/rshkkngtm08/taggedviewer/releases/latest`)、リリース・リポジトリへの
  リンク (設定画面・更新バナー・README・`docs/showcase.md`) を追随させた

### 追加

- プロンプト (PNG メタデータ) の全文検索を追加した。`image_prompts` と FTS5 の
  `image_prompt_fts` をスキーマに足し、A1111 の `parameters`、ComfyUI のワークフロー JSON、
  NovelAI の `Comment` から prompt / negative / model / seed を取り出す。検索欄は 2 文字以上で
  250ms のデバウンス後に AND 検索し、件数を表示する。索引化は起動 6 秒後にバックグラウンドで
  200 件ずつ進み、進捗を「プロンプトを解析中」として出す。読めなかったファイルは次回の起動で
  再試行する。Lightbox の詳細パネルから「同じプロンプトで探す」ができる
- 複数選択と一括操作を追加した。Ctrl (macOS は Cmd) クリックでトグル、Shift クリックで範囲選択。
  選択バーから一括のタグ追加・タグ削除・未タグに戻す (再タグ付け) ができる。選択は画像 ID で
  持ち、絞り込みを変えたら解除する
- サムネイルの先読みを追加した。表示範囲の先 60 枚 (250ms のデバウンス、同時 3 枚) を
  `thumbs:prefetch` で温め、起動直後は先頭 48 枚を先に生成する。登録済みのパスだけを受け付ける

### 改善

- サムネイルキャッシュに容量上限 (512 MB) と古い順の削除を入れた。キャッシュを読むたびに
  mtime を更新するので、よく見る画像は残る。掃除は起動時と書き込み後に 5 分間隔で 1 回だけ
- `media://?size=thumb` のキャッシュ処理を `thumbnail-cache.ts`、生成経路を `thumbnail-pipeline.ts`
  に切り出し、先読みと本表示が同じ処理を使うようにした
- Release ワークフローを高速化した。`node_modules` (ロックファイルのハッシュをキー) と
  electron-builder のツールをキャッシュし、ヒット時は `npm ci` を省略。`npm run build` が
  typecheck を内包するのに独立ステップでも回していた重複と、`test:unit` による
  lint / typecheck の再実行を外した。実測で 5 分 07 秒 → 3 分 46 秒

## 0.4.0 - 2026-12-03

### 性能

- サムネイル生成 (`sharp`) をサムネイル専用の UtilityProcess (`--thumbnail-worker`) に
  分離した。`ThumbnailService` が遅延起動し、60 秒アイドルで終了する。起動失敗・異常終了・
  応答なし時はメインプロセス内の `sharp` にフォールバックする。起動→最初のサムネイルは
  692 / 806 ms で退行なし
- タグ検索の絞り込みから並べ替えと小文字化を外した (タグ一覧か並び順が変わったときだけ
  計算する)。10,000 タグで 6 文字入力の描画が 103 → 80 ms
- タグ絞り込みの一覧と件数を 1 クエリに統合した (`COUNT(*) OVER ()`)。10,000 枚・3 タグで
  旧 2 往復 70.0 ms → 62.7 ms。`db:getImagesByTags` は `{ images, total }` を返し、
  不要になった `db:getImagesByTagsCount` を削除した
- 拡張子ソートを `GetExtension` UDF から `images.extension` (生成列) + 索引
  `idx_images_extension` に置き換えた。10,000 枚で 22.2 → 0.08 ms。既存ライブラリは
  起動時の `ALTER TABLE` で列が増えるため再構築は不要。索引の分だけ DB が約 1 MB
  (10,000 枚) 増える

### 改善

- タグ付けの進捗に、残り枚数と完了までの目安時間を表示するようにした。実測した
  1 枚 400 ms から計算し、7,433 枚なら「約 50 分」と出る。進捗イベントに
  `phase: 'tagging'` を付け、開始直後からタグ付けとして表示する
- 設定「並列処理数」の説明とラベルを実測に合わせた。推論がボトルネックで、
  同時 1 → 8 でも 14% しか速くならない (2 でほぼ頭打ち)。既定値 2 は 1 より約 1.1 倍速く、
  4 以上との差は小さいので据え置き
- 設定に「サムネイル生成」(高速 / 高画質) を追加した。既定は高速 (OS + アンシャープ)、
  高画質は sharp。設定キーは `thumbnailQuality`
- サムネイル生成で OS のサムネイル (Windows は WIC、macOS は QuickLook) を先に使うようにした。
  sharp の 12.5 ms/枚 → 7.3 ms/枚 (8 並列) になり、cold スクロール中のサムネイルが
  0/28 → 28/28 枚になった。Linux・非対応の形式・失敗時は sharp にフォールバックする

### 計測

- タグ生成を CPU 実行にしたときの ONNX Runtime スレッド数を振った。DML の 405 ms/枚が
  最速で、CPU は既定 435 ms、`intraOpNumThreads` を下げると遅くなる (8 で 564 ms)。
  CPU 側に伸びしろはなかった
- 実在ライブラリ用の計測を追加した (`BENCH_LIBRARY=<パス> npm run bench:real` /
  `bench:real:launch`)。実データ 7,433 枚 (PNG 2〜3.6 MB) でスキャン 265 ms、一覧 0 ms、
  サムネイル生成 36 ms/枚 (並列 10.8 ms)。アプリは起動 → 最初のサムネイル 809 ms、
  表示中の 24 枚が揃うまで 1,074 ms。cold スクロール中は 28 枚が未デコードのまま
- 大量タグの UI 計測を追加した (`npm run bench:tags`)。10,000 タグで起動 → タグ 347 ms、
  検索 6 文字で 103 ms、タグクリック → グリッド 73 ms、スクロール p95 9 ms。
  E2E で観測していた「要素取得に約 3 秒」は再現せず 5 ms だった
- サムネイル生成 (`sharp`) の計測を追加した (`npm run bench:thumb`)。1200x900 PNG で
  15.8 ms/枚、4000x3000 JPEG で 67.0 ms/枚、8 枚並列で 5.8 ms/枚
- グリッドのスクロール計測を追加した (`npm run bench:scroll`)。10,000 枚で p95 10 ms、
  32 ms を超えるフレームはほぼなし
- `media://` の `?size=thumb` の生成処理を `src/main/thumbnail.ts` に切り出し、
  テストと計測が実コードと同じ処理を使うようにした
- 合成ライブラリを使う計測を追加した (`bench/`)。`npm run bench:db` で DB・スキャン・クエリを
  1,000 枚と 10,000 枚で比較し、`npm run bench:launch` で起動から最初のサムネイルまでを測る
- 10,000 枚 (タグ 250,000 件) の実測では、スキャン 134 ms、初回登録 111 ms、
  変更なし同期 164 ms、一覧 1 ページ目 0.1 ms。DB はボトルネックではなかった
- 起動から最初のサムネイル表示は 1.3〜2.2 秒 (2 回計測)。改善候補は `TODO.md` に整理した

## 2026-12-02

### ドキュメント

- ワークスペース共通ルール (`../AGENTS.md`) に合わせ、`AGENTS.md` を規約・検証コマンド・
  現在の状況に整理した。冒頭に上位ルールへの参照を追加
- 実装仕様と開発メモを `docs/` に集約した (`architecture.md`、`performance.md`、
  `pitfalls.md`、`showcase.md`)
- `TODO.md` を未完了のみに整理した。完了済みの起動高速化 Phase 1〜3 は本書へ移した

### テスト

- `tests/db*.test.ts` の除外を解除し、DB・ソート・移行テストを `npm run test:unit` と CI で
  実行するようにした。接続漏れと存在しない `vi.setMock` を修正し、各テストは一時ライブラリを使う

### 修正

- 旧スキーマのライブラリ DB に `file_modified_at` が無い場合、`initSchema` で列を追加してから
  インデックスを作るようにした (旧 DB を開くと `no such column` で失敗していた)

### 監査

- コードベース全体を監査し、不具合・性能・構造・クリーンアップの項目を `TODO.md` に
  優先度付きで記録した

### 不具合修正

- preload に `shell.openExternal` 相当の API を追加し、設定画面の更新リンクと GitHub ボタンが
  動くようにした (存在しない `window.electron.shell` を参照していた)
- `en.json` の欠落キーを補完し、未使用キーを削除した。日本語ハードコードもロケールへ移した
- WD14 ワーカーの起動タイムアウトと失敗時の reject を追加し、ハングを解消した
- ワーカー起動失敗時に元の例外が捨てられ、`WD14 worker is not available` に置き換わる
  問題を修正した（テストで検出）
- サムネイル (`media://...?size=thumb`) が 403 になる問題を修正した。URL のホストは
  小文字化されるため `media://e/...` が DB の `E:\...` と一致していなかった。
  `normalizeMediaFilePath` でドライブレターを復元する
- `requestSingleInstanceLock` と `before-quit` の DB クローズを追加した
- `media://` を DB 登録済みの画像のみに制限した
- ドラッグ用アイコンを固定画像にし、毎回元画像を読み込まないようにした
- `App.tsx` の setState アップデータ内副作用を除去した
- 旧スキーマ DB の `file_modified_at` 列補完を `db/schema.ts` に移した

### 性能

- `prepare` のキャッシュ、`INSERT OR IGNORE` 化、タグ ID のメモ化で DB の N+1 を解消した
- タグ一覧の件数キャッシュを追加し、ページ追加ごとの取得をやめた
- キュー監視のポーリングをワーカープールに置き換え、スキャンのサブディレクトリを並列化した
- サムネイルの書き込みを非同期化し、スライドショーの進捗を CSS アニメーションにした
- Watcher の削除をバルク化し、追加時に `mtime` を記録するようにした

### 構造

- `db.ts` を `db/{connection,schema,statements,queries,sync}.ts` に分割した
- `scan:start` と `syncLibrary` の登録処理を `addFilesInBatches` に共通化した
- レンダラーに型付き IPC クライアント (`lib/ipc.ts`) を追加し、`@ts-ignore` を削減した
- `App.tsx` を `useLibraryData` / `useTagGroups` に分割し、`useIpc` の再初期化を止めた
- `media://` URL、メタデータ取得、シャッフル、入力欄判定を共通化した
- 型を `src/shared/types.ts` に集約し、空ディレクトリを削除した

### テスト・開発環境

- main 側のテストを node 環境で実行するようにし、実行時間を短縮した
- `integrity.test.ts` を `RUN_INTEGRITY=1` の opt-in にした
- 未使用依存 (`jimp`、`lowdb`、`clsx`、`tailwind-merge`、`@types/chokidar`) を削除した
- 本番ビルドの詳細ログを `TAGGEDVIEWER_DEBUG` で切り替えるようにした
- E2E を実ユーザーのライブラリから切り離した。一時ライブラリ (実 PNG とタグをシード) と
  一時 `userData` で起動し、実データを変更しない。3 本とも 6 秒で完了する
- E2E の Electron 起動を `node_modules/.bin/electron.cmd` から実 `electron.exe` に変更した
  (Windows では `.cmd` 指定だと起動待ちが返らず 30 秒でタイムアウトしていた)

## 0.3.0 - 2026-11-13

### パフォーマンス

- 起動高速化 Phase 1: `scan:resume` の非ブロッキング化、`idx_images_date` の追加、
  タグ集計を `LEFT JOIN` + `GROUP BY` に変更
- Phase 2: `scanDirectory` の Dirent 化と `stat` の 32 並行化、同期・削除のバッチ化
- Phase 3: 自動同期の 3 秒遅延、進捗イベントの再取得間引き、スキャン/タグ付けの進捗表示

### 変更

- キュー処理から PNG メタデータのプロンプトタグ抽出を削除した。メタデータはビューアでの
  表示のみになる

### テスト

- DB テストを `tests/` へ移動し、better-sqlite3 のネイティブアドオンによる CI クラッシュを回避した
