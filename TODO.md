# TaggedViewer TODO

未着手・未完了の作業だけを置く。完了した作業は `CHANGELOG.md`、設計と実測は `docs/` にある。

2026-12-05 に、ドキュメントの仕様と現在の実装を突き合わせて監査した。P1 (挙動・データが
壊れるもの) は同じ日に修正済み。残りは性能 (P2) と保守性・仕様の整理。着手したら TDD で
先にテストを書き、`npm run test:unit` (DB 変更時は build + `npm run test:e2e`) を通す。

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
