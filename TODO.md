# TaggedViewer TODO

未着手・未完了の作業だけを置く。完了した作業は `CHANGELOG.md`、設計と実測は `docs/` にある。

2026-12-05 に、ドキュメントの仕様と現在の実装を突き合わせて監査した。P1 は挙動・データが
壊れるもの、性能と保守性は P2 相当。着手したら TDD で先にテストを書き、`npm run test:unit`
(DB 変更時は build + `npm run test:e2e`) を通す。

## 最優先 (監査 2026-12-05 の P1)

- [ ] **ライブラリ切替後の手動スキャンが即中断する**: `stopBackgroundTasks` が
      `abortSync()` でモジュール変数 `isSyncAborted` を立て、`scan:start` はそれを戻さない。
      `addFilesInBatches` が最初のバッチで break する。実行開始時にフラグを戻す
      (または実行ごとのトークンにする)。`src/main/db/sync.ts`, `src/main/ipc.ts`
- [ ] **推論失敗が「タグ 0 件の成功」として保存される**: `worker-app` はエラー時も
      `TAG_IMAGE_RESULT` に `error` を付けて空配列を返し、`wd14.ts` は `error` を無視して
      resolve、`tagger.ts` は例外も握り潰して `[]` を返す。結果として `processed=1` になり
      再試行されない。`error` を reject へ伝播し、失敗画像は未処理へ戻すか失敗回数を記録する。
      `src/main/worker-app.ts`, `src/main/wd14.ts`, `src/main/tagger.ts`,
      `src/main/services/QueueService.ts`
- [ ] **メタデータの寸法・形式・サイズが常に空**: `MetadataService.getImageMetadata` は
      `text` しか返さないのに、スライドショーの情報パネルは `width` / `height` / `format` /
      `size` を表示する。sharp の metadata から返し、テストで固定する。
      `src/main/services/MetadataService.ts`,
      `src/renderer/src/components/Gallery/Slideshow.tsx`
- [ ] **ランダム順でページを追加すると重複・欠落する**: ページごとに `ORDER BY RANDOM()` を
      実行している。セッション内で順序を固定する (乱数シード、ID 列、一時テーブル) か、
      ランダム時はページングを無効にする。`src/main/db/queries.ts`,
      `src/renderer/src/hooks/useLibraryData.ts`
- [ ] **既存ファイルの更新日時が更新されない**: `insertImagesBulk` は `INSERT OR IGNORE` で
      既存行を触らず、watcher も `change` を見ない。画像を差し替えても日付ソートが古いまま、
      再タグ付けもされない。mtime が変わった行を UPDATE し、必要なら `processed=0` に戻す
      (watcher の `change` も拾う)。`src/main/db/queries.ts`, `src/main/db/sync.ts`,
      `src/main/services/WatcherService.ts`
- [ ] **キュー停止・ライブラリ切替が競合する**: `stopQueue` はフラグを立てるだけで実行中を
      待たず、`processQueue` は開始時に設定からスレッド数を読み直すため「開始前の停止」が
      効かない。切替直後の `scan:resume` は `isProcessing` で `alreadyRunning` を返し、
      古いキューは止まる。実行を await できるようにし、ライブラリごとの世代トークンで
      古い結果を捨てる。`src/main/services/QueueService.ts`, `src/main/ipc.ts`
- [ ] **推論にタイムアウトがない**: ワーカーがハングすると `tagImageWD14` が永久に pending に
      なり、`isProcessing` が立ったまま以後のタグ付けが動かない。リクエスト単位の
      タイムアウトとワーカー再起動を入れる。`src/main/wd14.ts`,
      `src/main/services/QueueService.ts`
- [ ] **初回の並列タグ付けでモデルを二重ロードする**: ワーカーの `loadModel` は `session` が
      入る前に await するため、同時に届いた `TAG_IMAGE` がそれぞれ InferenceSession を作る。
      ロード中の Promise を共有する。`src/main/worker-app.ts`
- [ ] **モデル DL の途中ファイルが完成扱いになる**: 保存先へ直接書き、クラッシュや切断で
      残った部分ファイルを `existsSync` が完成とみなす。`.part` → rename、サイズ/ハッシュ検証、
      進捗の UI 表示 (初回は数分沈黙する) を入れる。`src/main/worker-app.ts`
- [ ] **タグの改名・統合にスマートフォルダが追従しない**: 保存済み `smart_folders.filter` は
      タグ名を持つが、現在の絞り込みしか置換していない。改名/統合時に保存済み条件も更新する
      (またはタグ ID で保存する)。`src/main/db/queries.ts`, `src/renderer/src/App.tsx`
- [ ] **同名のスマートフォルダ保存が既存の条件を黙って上書きする**: 保存は
      `ON CONFLICT(name) DO UPDATE` なので、同じ名前で保存すると中身が置き換わる。上書きと
      決めて確認を出すか、別名を促すか決める。`src/main/db/queries.ts`,
      `src/renderer/src/components/Sidebar/Sidebar.tsx`

## 機能

- [ ] **タグ・お気に入りのエクスポート / インポート**: DB が壊れたときの保険
- [ ] **E2E を CI に載せる**: Ubuntu ランナーでは `xvfb-run` が必要
- [ ] **`RUN_INTEGRITY=1` の定期実行**: 実モデル推論とビルド成果物を使うテストは opt-in

## 改善 (性能)

- [ ] **`media://` のたびに `prepare` + `existsSync` + DB 2 回**: ステートメントキャッシュと
      許可パスのキャッシュ (スキャン世代で無効化) を使う。`src/main/main-app.ts`
- [ ] **サムネイルのキーがパスのみ**: 差し替えた画像で古いサムネイルが返る。サイズ + mtime を
      キーに含める。書き込みは tmp → rename にして途中ファイルを読ませない。同じパスの
      同時生成も 1 本にまとめる。`src/main/thumbnail-cache.ts`,
      `src/main/main-app.ts`, `src/main/thumbnail-pipeline.ts`
- [ ] **スキャナの並行度が階層ごとに掛け算になる**: 4 並列の再帰 × 各 32 stat。全体の
      リミッタにする。`src/main/scanner.ts`
- [ ] **`getUnprocessedImages` が未処理を全件メモリへ載せる**: LIMIT でバッチ取得する。
      `src/main/services/QueueService.ts`, `src/main/db/queries.ts`
- [ ] **サイドバーのタグ分類が毎レンダーで 10,000 件を filter**: `favoriteTags` /
      `otherTags` を `useMemo` にする。`src/renderer/src/components/Sidebar/Sidebar.tsx`
- [ ] **未絞り込みの初回だけ IPC が 2 往復**: `getImages` + `getImageCount` を、一覧クエリの
      `COUNT(*) OVER ()` で 1 往復にまとめる。`src/main/db/queries.ts`,
      `src/renderer/src/hooks/useLibraryData.ts`
- [ ] **タググループ編集モーダルが全タグを DOM に描画**: 10,000 タグで開くと重い。仮想化するか
      上限を置く。`src/renderer/src/components/TagGroupModal/TagGroupModal.tsx`
- [ ] **プロンプト索引が非 PNG も空行で索引化し、1 枚ごとに IPC を送る**: 拡張子で読み取りを
      省き、進捗は 200ms 程度に間引く。`src/main/prompt-index.ts`,
      `src/main/prompt-index-runner.ts`
- [ ] **未索引の取得がバッチごとに images を全走査**: `NOT EXISTS` + 索引、または ID カーソルに
      する。`src/main/db/queries.ts`
- [ ] **タググループ取得がグループ数だけクエリを投げる (N+1)**: 1 クエリにまとめる。
      `src/main/db/queries.ts`
- [ ] **メタデータ取得がファイル全体を `readFileSync` する**: PNG は先頭だけ読む。sharp の
      結果と合わせて 1 回で返す。`src/main/services/MetadataService.ts`
- [ ] **ファイル操作が逐次で進捗もキャンセルもない**: コピー/移動の進捗と並列化を入れる。
      `src/main/file-ops.ts`, `src/renderer/src/components/Gallery/SelectionBar.tsx`

## 改善 (保守性・仕様)

- [ ] **スキーマのバージョン管理がない**: `initSchema` へ後方互換の ALTER を足していく方式で、
      適用順を追えない。`PRAGMA user_version` と連番マイグレーションにする。
      `src/main/db/schema.ts`
- [ ] **`tsconfig.json` の `include` が `src` のみ**: `tests/` と `bench/` は型チェックされない。
      別の tsconfig で `tsc --noEmit` を通す。`@renderer/*` の path も Vite の alias
      (`src/renderer/src`) とずれている。`tsconfig.json`, `package.json`
- [ ] **CI が `npm install --legacy-peer-deps`**: ロックファイルとのズレを検出できない。
      `npm ci` に揃え、peer 依存の衝突を解消する。lint / typecheck の二重実行も整理する。
      `.github/workflows/ci.yml`
- [ ] **未使用の IPC / クライアントを整理**: `db:getImagesByTags`, `lib:cleanup`,
      `db:resetProcessed`, `db:maintenance:fixDates`。`lib:switch` / `lib:getRecent` は
      クライアント定義だけがあり画面から使えない。`src/main/ipc.ts`,
      `src/renderer/src/lib/ipc.ts`
- [ ] **`images.hash` が未使用**: 変更検知に使うか、列を削除する。
      `src/main/db/schema.ts`, `src/shared/types.ts`
- [ ] **巨大ファイルと `any`**: `queries.ts` 887 行 / `ipc.ts` 630 行 / `: any` 48 箇所。
      ドメイン別に分割し、DB 行の型を付ける。`src/main/db/queries.ts`, `src/main/ipc.ts`
- [ ] **DB 設定の `JSON.parse` が無防備**: `settings` の 1 値が壊れると `settings:get` が throw し、
      レンダラーの初期化が途中で止まる。キーごとに fallback する。
      `src/main/db/queries.ts`
- [ ] **`global-settings.json` の書き込みが非原子的で形も検証しない**: tmp → rename と
      既定値マージにする。`src/main/GlobalSettings.ts`
- [ ] **仕様書と実装のズレ**: プロンプト検索はタグ条件と併用できる (architecture は
      「無視する」)、`pitfalls` の `ESCAPE '\'` と `HAVING` は現行と違う、README の
      「sharp」と「AND 検索のみ」も古い。`docs/architecture.md`, `docs/pitfalls.md`,
      `README.md`
- [ ] **`integrity.test.ts` の `it.skip` は `RUN_INTEGRITY=1` でも走らない**: 実装するか削除する。
      `src/main/integrity.test.ts`
- [ ] **`package.json` の説明が "Local LLM Tagging"、author が Antigravity、license / engines が
      ない**: 配布物のメタデータを直す。`package.json`, `electron-builder.yml`
- [ ] **renderer へ `ipcRenderer` 全体を公開し `sandbox: false`**: 必要チャンネルだけの preload と
      sandbox 有効化を検討する。CSP の `img-src https:` も絞る。`src/preload/index.ts`,
      `src/main/main-app.ts`, `src/renderer/index.html`
- [ ] **renderer から渡るパスの検証が不統一**: `image:getMetadata`, `ondragstart`, `scan:start` は
      任意パスを受け付ける。`media://` と同じ「登録済みのみ」の方針にする。
      `src/main/ipc.ts`
- [ ] **クリーンアップの `LIKE` が兄弟ディレクトリを含む**: `libraryPath + '%'` は `D:\images` が
      `D:\images_old` にも一致する。区切り文字まで含める。`src/main/db/sync.ts`
- [ ] **`getImagePathsByIds` が SQLite の変数上限 (32,766) を超え得る**: 選択枚数が多いと
      `too many SQL variables` になる。500 件ずつに分ける。`src/main/db/queries.ts`
- [ ] **名前順がファイル名ではなくフルパス順**: 階層のあるライブラリで表示と並びが一致しない。
      `src/main/db/queries.ts`
- [ ] **ファイル名に `#` を含む画像が開けない**: `mediaUrl` の `encodeURI` は `#` を残すため
      フラグメント扱いになる。セグメント単位でエンコードする。
      `src/renderer/src/lib/media.ts`
- [ ] **`Ctrl/Cmd+A` は読み込み済みの画像だけを選ぶ**: 仕様の「全選択」と違う。全 ID を選ぶか、
      文言を「表示中を全選択」に直す。`src/renderer/src/App.tsx`
- [ ] **`db:clear` が `tag_groups` と `smart_folders` を残す**: タグ削除後も空のグループ/条件が
      残る。消すか、残すと決めて表示を直す。`src/main/db/queries.ts`
- [ ] **FK は better-sqlite3 の既定 (ON) に依存している**: `initPragma` で明示し、CASCADE の
      テストを置く。`src/main/db/schema.ts`
- [ ] **メタデータ表示が前の画像のまま**: `useImageMetadata` は filepath 変更時に前回値を
      保持する。読み込み中は null にする。`src/renderer/src/hooks/useImageMetadata.ts`
- [ ] **スライドショーのランダム履歴がページ追加でリセット**: `images.length` の変化で
      シャッフルを引き直す。`src/renderer/src/components/Gallery/Slideshow.tsx`
- [ ] **キーボード / スクリーンリーダー**: グリッドのセルが `div` の onClick、
      `ImageViewer` のタグは `button` の中に click する `div`。フォーカス可能な要素に直す。
      `src/renderer/src/components/Gallery/ImageGrid.tsx`,
      `src/renderer/src/components/Gallery/ImageViewer.tsx`
- [ ] **React の ErrorBoundary がない**: 描画中の例外で画面が白くなる。境界を置く。
      `src/renderer/src/main.tsx`
- [ ] **main に `unhandledRejection` のハンドラがない**: 待っていない `processQueue` などの
      失敗が握り潰される/プロセスを落とす。ログを残す。`src/main/index.ts`

## 配布 (F)

- [ ] **コード署名**: 未署名だと SmartScreen の警告が出る。証明書の用意
- [ ] **ポータブル版**: `userData` を exe の隣に置けるようにする
- [ ] **自動アップデートの実機確認**: 検知 → `app:downloadUpdate` → `app:installUpdate`
      (`quitAndInstall`) を Windows のインストーラで確認する。v0.4.0 のインストールと起動は
      確認済み。更新通知の検知・適用は未確認 (新しい版を公開して確かめる)

## 計測 (実ライブラリが必要)

`BENCH_LIBRARY=<パス>` を渡したときだけ走る。実測値と分析は `docs/performance.md`。

- [ ] サムネイル先読みの効果。起動直後のスクロールと、一通り表示した後の再スクロールを別々に測る
- [ ] プロンプト索引化の所要時間と DB 増分 (数千枚)
