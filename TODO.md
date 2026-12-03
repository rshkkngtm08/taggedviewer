# TaggedViewer TODO

未完了の作業。完了した項目は `CHANGELOG.md` へ移す。
2026-12-02 の監査項目は実装済み。次はパフォーマンスチューニング。

## パフォーマンス (次の作業)

計測は `npm run bench:db` / `bench:thumb` / `bench:launch` / `bench:scroll` / `bench:tags`、
実在ライブラリは `BENCH_LIBRARY=<パス> npm run bench:real` / `bench:real:launch`。
実測値と分析は `docs/performance.md`。
2026-12-03 の計測では、DB・スキャンは 10,000 枚でもボトルネックではなかった。
拡張子ソートは生成列 + 索引化済み、タグ絞り込みの件数も一覧クエリに統合済み。
スクロールとサムネイル生成も計測済み (グリッドは p95 10 ms、sharp は 1 枚 16〜67 ms)。
10,000 タグでもサイドバーは仮想化が効いており、タグ検索の無駄も削減済み。
サムネイル生成もワーカープロセスへ分離し、OS のサムネイル生成 (WIC) + アンシャープで
sharp の 1.7 倍まで短縮済み (実データ 7,433 枚で 12.5 → 7.3 ms/枚、cold スクロールで 28/28 枚)。
この節の持ち越しはない。

## スライドショー

- [ ] **コントロール UI のブラッシュアップ**: コントロールバーと操作感を改善する
      (クロスフェードと進捗バーは実装済み)

## 自動アップデート

- [ ] **パッケージ版での実機確認**: 検知 → `app:downloadUpdate` → `app:installUpdate`
      (`quitAndInstall`) の流れを Windows のインストーラで確認する。開発環境では
      `app.isPackaged` が false のためダウンロードは動かない

## テスト

- [ ] **E2E を CI に載せる**: 現在は手動実行のみ。Ubuntu ランナーで Electron を動かすには
      `xvfb-run` が必要になる
- [ ] **`RUN_INTEGRITY=1` の定期実行**: 実モデル推論とビルド成果物を使うテストは opt-in に
      したため、リリース前に手動で回す運用を決める
