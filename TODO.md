# TaggedViewer TODO

未着手・未完了の作業だけを置く。完了した作業は `CHANGELOG.md`、設計と実測は `docs/` にある。

2026-12-05 に、ドキュメントの仕様と現在の実装を突き合わせて監査した。P1 (挙動・データが
壊れるもの) は同じ日に修正済み。残りは性能 (P2) と保守性・仕様の整理。着手したら TDD で
先にテストを書き、`npm run test:unit` (DB 変更時は build + `npm run test:e2e`) を通す。

## 機能

- [ ] **タグ・お気に入りのエクスポート / インポート**: DB が壊れたときの保険
- [ ] **E2E を CI に載せる**: Ubuntu ランナーでは `xvfb-run` が必要
- [ ] **`RUN_INTEGRITY=1` の定期実行**: 実モデル推論とビルド成果物を使うテストは opt-in

## 改善 (保守性・仕様)

- [ ] **スキーマのバージョン管理がない**: `initSchema` へ後方互換の ALTER を足していく方式で、
      適用順を追えない。`PRAGMA user_version` と連番マイグレーションにする。
      `src/main/db/schema.ts`
- [ ] **`tsconfig.json` の `include` が `src` のみ**: `tests/` と `bench/` は型チェックされない。
      別の tsconfig で `tsc --noEmit` を通す。`@renderer/*` の path も Vite の alias
      (`src/renderer/src`) とずれている。`tsconfig.json`, `package.json`
- [ ] **巨大ファイルと `any`**: `queries.ts` 887 行 / `ipc.ts` 630 行 / `: any` 48 箇所。
      ドメイン別に分割し、DB 行の型を付ける。`src/main/db/queries.ts`, `src/main/ipc.ts`
- [ ] **renderer へ `ipcRenderer` 全体を公開し `sandbox: false`**: 必要チャンネルだけの preload と
      sandbox 有効化を検討する。CSP の `img-src https:` も絞る。`src/preload/index.ts`,
      `src/main/main-app.ts`, `src/renderer/index.html`
- [ ] **`scan:start` は任意のパスを受け付ける**: 初回スキャンのため登録済みチェックができない。
      初回も `lib:open` に統合するか、ダイアログで選んだパスだけ許可する。`src/main/ipc.ts`
- [ ] **名前順がファイル名ではなくフルパス順**: 階層のあるライブラリで表示と並びが一致しない。
      `src/main/db/queries.ts`
- [ ] **スライドショーのランダム履歴がページ追加でリセット**: `images.length` の変化で
      シャッフルを引き直す。`src/renderer/src/components/Gallery/Slideshow.tsx`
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
