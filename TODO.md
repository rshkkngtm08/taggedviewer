# TaggedViewer TODO

未着手・未完了の作業だけを置く。完了した作業は `CHANGELOG.md`、設計と実測は `docs/` にある。

2026-12-05 に、ドキュメントの仕様と現在の実装を突き合わせて監査した。P1 (挙動・データが
壊れるもの) は同じ日に修正済み。2026-12-06 までに保守性の整理 (スキーマ移行、型、preload、
a11y) も終えた。残りは配布と実ライブラリでの計測。着手したら TDD で
先にテストを書き、`npm run test:unit` (DB 変更時は build + `npm run test:e2e`) を通す。

## 配布 (F)

- [ ] **GitHub Pages の有効化**: 使い方マニュアル (`docs/index.html`) を公開する。
      Settings → Pages → Deploy from a branch → `main` / `/docs` を選ぶ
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

## 配布サイズ

2026-12-08 に「配布バイナリが大きい」を課題として上げた。案A (テスト用モデルの除外、
Windows x64 以外のネイティブバイナリの削除、locales の限定、レンダラー依存の
`devDependencies` 化) は実施済みで、残りは下記。効果測定をしてから決める。

案B (WD14 モデルの軽量化) は 2026-12-09 に**見送り**とした。fp16 はファイルだけ半分 (370 →
185 MB) になり出力も完全一致だが、メモリは変わらず CPU の推論は +11%。int8 は 7 倍遅いか、
タグ集合が Jaccard 0.50〜0.67 まで崩れる。数値は `docs/performance.md` の
「WD14 モデルの量子化」にある。小型タガー (MobileNetV3 系) も同じ理由で見送り
- [ ] **案C: Tauri 2 への移行検討**: Electron の床 (~150 MB) を外す唯一の案。
      インストーラ 30〜45 MB (CPU 推論) / 65〜80 MB (DirectML) 見込み。レンダラー (React) は
      流用でき、DB (`rusqlite`)・IPC・サムネイル (WIC)・監視 (`notify`)・更新
      (`tauri-plugin-updater`)・MSIX の再構築が書き直し対象。起動時間とメモリも実測する
- [ ] **案D: .NET (WPF / WinUI 3) の検討**: self-contained + ORT で 75〜120 MB 見込み。
      容量面で案C に劣り、UI も XAML で書き直すため優先度は低い
- [ ] **効果測定の共通条件を決める**: インストーラ / 展開後 / 初回 DL / 起動〜最初の
      サムネイル / タグ付け 1 枚 / RAM。`docs/performance.md` と同じ手順で記録する

## 計測 (実ライブラリが必要)

`BENCH_LIBRARY=<パス>` を渡したときだけ走る。実測値と分析は `docs/performance.md`。

- [ ] 一通り表示した後に再スクロールしたときのサムネイル先読みの効果。初見のスクロール
      (1 画面目と 2 画面目以降) は 2026-12-08 に計測済みで、`thumbs:prefetch` と重なり差は出なかった
- [ ] プロンプト索引化の所要時間と DB 増分 (数千枚)
