# TaggedViewer TODO

未着手・未完了の作業だけを置く。完了した作業は `CHANGELOG.md`、設計と実測は `docs/` にある。

2026-12-05 に、ドキュメントの仕様と現在の実装を突き合わせて監査した。P1 (挙動・データが
壊れるもの) は同じ日に修正済み。残りは保守性・仕様の整理、配布、実ライブラリでの計測。着手したら TDD で
先にテストを書き、`npm run test:unit` (DB 変更時は build + `npm run test:e2e`) を通す。

## 機能

- [ ] **タグ・お気に入りのエクスポート / インポート**: DB が壊れたときの保険
- [ ] **E2E を CI に載せる**: Ubuntu ランナーでは `xvfb-run` が必要
- [ ] **`RUN_INTEGRITY=1` の定期実行**: 実モデル推論とビルド成果物を使うテストは opt-in

## 改善 (保守性・仕様)

- [ ] **`any` の削減 (続き)**: 推論ワーカー (`wd14.ts` / `worker-app.ts`)、メタデータ、
      レンダラーの IPC 境界 (更新情報・画像メタデータ) は型付きにした。残りは DB 層
      (`connection.ts` / `schema.ts` / `statements.ts` の接続と `prepare`、`media-allow.ts`、
      `sync.ts` の送信)、サムネイルのホスト (`thumbnail-service.ts` /
      `thumbnail-worker-host.ts` / `thumbnail-worker.ts`)、`process-errors.ts`、
      `ImageGrid.tsx` の `forwardRef` / コンテナ
- [ ] **renderer へ `ipcRenderer` 全体を公開し `sandbox: false`**: 必要チャンネルだけの preload と
      sandbox 有効化を検討する。CSP の `img-src https:` も絞る。`src/preload/index.ts`,
      `src/main/main-app.ts`, `src/renderer/index.html`
- [ ] **`scan:start` は任意のパスを受け付ける**: 初回スキャンのため登録済みチェックができない。
      初回も `lib:open` に統合するか、ダイアログで選んだパスだけ許可する。`src/main/ipc/library.ts`
- [ ] **キーボード / スクリーンリーダー**: グリッドのセルが `div` の onClick、
      `ImageViewer` のタグは `button` の中に click する `div`。フォーカス可能な要素に直す。
      `src/renderer/src/components/Gallery/ImageGrid.tsx`,
      `src/renderer/src/components/Gallery/ImageViewer.tsx`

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
