# TaggedViewer TODO

未着手・未完了の作業だけを置く。完了した作業は `CHANGELOG.md`、設計と実測は `docs/` にある。

2026-12-05 に、ドキュメントの仕様と現在の実装を突き合わせて監査した。P1 (挙動・データが
壊れるもの) は同じ日に修正済み。2026-12-06 までに保守性の整理 (スキーマ移行、型、preload、
a11y) も終えた。残りは配布と実ライブラリでの計測。着手したら TDD で
先にテストを書き、`npm run test:unit` (DB 変更時は build + `npm run test:e2e`) を通す。

## 配布 (F)

- [ ] **コード署名**: 未署名だと SmartScreen の警告が出る。証明書の用意
- [ ] **ポータブル版**: `userData` を exe の隣に置けるようにする
- [ ] **Microsoft Store 版**: Partner Center で名前を予約し、identity
      (`Package/Identity/Name` / `Package/Identity/Publisher` / `PublisherDisplayName`) を
      `appx` ターゲットへ入れて `npm run dist:store` で `.appx` を作るところまで済み
      (バージョンは 1.0.1。MSIX は Major が 0 にできないため。`tests/packaging.test.ts` で固定)。
      プライバシーポリシーは `docs/privacy-policy.md` に書き、公開 URL は GitHub の blob
      (`https://github.com/rshkkngtm08/taggedviewer/blob/main/docs/privacy-policy.md`) を使う。
      紹介ページを作るときに GitHub Pages へ移す。残りはスクリーンショットを用意して
      Partner Center に提出する。ストア版で自動更新を使わない分岐は入れた
      (`src/main/distribution.ts`)
- [ ] **自動アップデートの実機確認**: 検知 → `app:downloadUpdate` → `app:installUpdate`
      (`quitAndInstall`) を Windows のインストーラで確認する。v0.4.0 のインストールと起動は
      確認済み。更新通知の検知・適用は未確認 (新しい版を公開して確かめる)

## 計測 (実ライブラリが必要)

`BENCH_LIBRARY=<パス>` を渡したときだけ走る。実測値と分析は `docs/performance.md`。

- [ ] 一通り表示した後に再スクロールしたときのサムネイル先読みの効果。初見のスクロール
      (1 画面目と 2 画面目以降) は 2026-12-08 に計測済みで、`thumbs:prefetch` と重なり差は出なかった
- [ ] プロンプト索引化の所要時間と DB 増分 (数千枚)
