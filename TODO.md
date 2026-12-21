# TaggedViewer TODO

未着手・未完了の作業だけを置く。完了した作業は `CHANGELOG.md`、設計と実測は `docs/` にある。

2026-12-05 に、ドキュメントの仕様と現在の実装を突き合わせて監査した。P1 (挙動・データが
壊れるもの) は同じ日に修正済み。2026-12-06 までに保守性の整理 (スキーマ移行、型、preload、
a11y) も終えた。残りは配布と実ライブラリでの計測。着手したら TDD で
先にテストを書き、`npm run test:unit` (フロント) と `cargo test` (Rust)・E2E (`node tests/e2e.cjs`) を通す。

## Rust/Tauri化

Electron 版を Tauri 2 (Rust) に置き換えて v2 としてリリースするための作業。2026-12-21 に
v2.0.0 を公開した。Rust は `src-tauri/`、フロントのビルド設定は `ui/`。上から順に進める。
各項目の詳細は `docs/tauri.md` の「残りの作業・制約」と `docs/architecture.md`。あなたの判断・実機操作が
要る項目は `OWNER_TASKS.md` にまとめた。

### 1. 仕様・ドキュメント・構成

- [x] SPEC を Rust/Tauri 版に更新 (`README.md`、`docs/architecture.md`)
- [x] `poc/tauri` を本体構成 (`src-tauri/`、`ui/`) に移し、Electron 実装 (`src/main`・
      依存・electron-builder 設定) を撤去する (`refactor/tauri-layout` で実施し、
      2026-12-21 に `main` へマージ)
- [x] `AGENTS.md` (検証コマンド・構成・「現在の状況と引き継ぎ」) を Tauri 版に更新
- [x] `docs/pitfalls.md` / `docs/performance.md` / `docs/store.md` / `docs/privacy-policy.md` /
      使い方マニュアルを Tauri 版に更新 (2026-12-19 に画面写真を v2.0.0 で撮り直し)
- [x] `CHANGELOG.md` に Tauri 版の変更を追記

### 2. セキュリティ・アプリの素性

- [x] `tauri.conf.json` から検証用の `--remote-debugging-port=9223` を外す
      (E2E は `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` で付ける)
- [x] CSP を設定する (`default-src 'self'`、画像は `http://media.localhost` と `data:` `blob:` だけ)
- [x] Tauri の capabilities / permissions を必要最小限に絞る (`core:event:default` だけ)
- [x] `productName`・version・identifier を本番用にする (`TaggedViewer` / `2.0.0` /
      `com.antigravity.taggedviewer`)。`app:getVersion` を設定値から返す
- [x] Electron 版の userData (`global-settings.json`・`models/`) からの移行
      (新しい identifier のデータ置き場所へ一度だけコピー)
- [x] 単一インスタンス化 (2 重起動を防ぎ、既存ウィンドウを前面へ)
- [x] 終了時の DB クローズ (WAL チェックポイント)
- [x] 本番ビルドで詳細ログを止める (`TAGGEDVIEWER_DEBUG=1` のときだけ stderr に出す)
- [x] `media` プロトコルのパス照合を Electron 版と同じにする (ドライブレターの大文字小文字・NFC)
- [x] `shell:showItemInFolder` のパスを検証し、空白・カンマを含むパスでも正しく開く
      (登録済みパスのみ。引用符・制御文字を含むパスは開かない)

### 3. 機能パリティ

- [x] サムネイルは縦横長い方を最長 (256px) とし、正方形の枠に収まるように作成する
      (中央切り抜きにしない。fast / high の両経路で長辺を 256 に揃える)
- [x] モデルのダウンロード (初回のみ。`models/` へ `.part` → サイズ確認 → rename。
      fp32 と `selected_tags.csv` を Hugging Face から取得、`TAGGEDVIEWER_OFFLINE=1` で無効化。
      URL は `TAGGEDVIEWER_MODEL_URL` / `TAGGEDVIEWER_TAGS_URL` で差し替え可)
- [x] DirectML 用 fp16 モデルのダウンロード (GitHub Releases の事前リリース
      `models-wd14-v1` から取得し、失敗時は Hugging Face の fp32 へフォールバック。
      2026-12-19 に公開と URL の 200・サイズ一致を確認)
- [x] タグ付けの並列化 (`threadCount` 本のスレッド。処理中の画像は二重に拾わない。
      失敗した画像は未処理のまま残し、次の `scan:resume` で再試行)
- [x] サムネイルの `thumbnailQuality = high` (画像クレートのデコード + 長辺 256 の枠に収める) と
      キャッシュ上限 512MB の LRU 削除 (5 分間隔。読み出しで mtime を更新)
- [x] `image:getMetadata` (寸法・形式・ファイルサイズ・PNG テキスト)
- [x] タグのエクスポート / インポート (`db:exportTags` / `db:importTags`、Electron 版と同じ JSON)
- [x] 画像のコピー / 移動 (`images:fileOperation`、`files:progress`、中止。4 並列、
      上書きせず連番、移動は DB からも外す)
- [x] Explorer へのドラッグ (`ondragstart`。`drag` crate の OLE ドラッグ。実機での取り出しは未確認)
- [x] 外部リンクを開く (`shell:openExternal`。http/https だけ許可、`window.api.openExternal` も接続)
- [x] 自動更新 (Tauri updater、署名鍵、GitHub Releases、Store 版では無効)
      (公開鍵は `tauri.conf.json`、秘密鍵は CI の `TAURI_SIGNING_PRIVATE_KEY` に登録済み。
      更新の実配信は未確認)

### 4. 配布

- [x] NSIS インストーラの表示名・出力名・アイコン・インストール先を本番用にする
      (`TaggedViewer_2.0.0_x64-setup.exe`、currentUser、日本語/英語)
- [x] Electron 版からのアップグレード経路を実機で確認 (2026-12-19 実機確認 OK)
- [x] コード署名は見送り (2026-12-19、費用をかけない方針。NSIS 版は SmartScreen の警告あり)
- [x] Microsoft Store (MSIX) パッケージの作成スクリプト (`tools/package-msix.ps1`・
      `windows/msix/AppxManifest.xml`・リリース CI 連携)。ローカルで 22.4 MB を生成し内容を確認
- [ ] Microsoft Store への 2.0.0.0 提出 (`OWNER_TASKS.md` 参照)
- [x] 同梱する `DirectML.dll` / ONNX Runtime のサードパーティライセンス表記
      (`src-tauri/resources/THIRD_PARTY_NOTICES.md` を同梱)
- [x] リリース CI (`.github/workflows/release.yml`) を Tauri ビルド・署名・資産差し替えに更新
      (tauri-action で NSIS と latest.json を公開し、MSIX を作成・artifact 保存。
      タグ実行時は Release に添付。2026-12-21 に `main` で `workflow_dispatch` を実行して成功。
      手動実行では Release を作らず、NSIS 18.7 MB (+ `.sig`) と MSIX 22.4 MiB の artifact を確認。
      2026-12-21 に `v2.0.0` タグの push で Release と `latest.json`・MSIX を公開済み)

### 5. テスト・CI

- [x] `media` プロトコルの単体テスト (未登録 403・404・パス変換)
- [x] 一部の DB 関数の単体テスト (タグバックアップの入出力、未処理取得の除外、ファイル操作)
- [x] IPC ハンドラの単体テスト (設定・タグ改名/統合/一括操作・グループ・スマートフォルダ・
      再タグ付け・キュー再開・クリア・ライブラリ切替。`dispatch` を app なしの AppState で呼ぶ)
- [x] 推論のモデル選択の単体テスト (DirectML は fp16 優先、CPU は fp32 優先、探索)
- [x] タグ付けキューの単体テスト (失敗画像の再試行、CPU フォールバックの候補順)
- [x] モデルダウンロードの単体テスト (`.part` とサイズ確認) と userData 移行の単体テスト
- [x] E2E の追加 (サムネイルの実寸と比率・`high`、設定の永続化、エラー系、単一インスタンス)
- [x] CI に Windows の Rust テスト (`cargo test` / clippy) と E2E ジョブを追加
      (`.github/workflows/tauri.yml`。2026-12-21 に `main` への push で成功)
- [x] 実モデル推論の opt-in テスト (`E2E_REAL_MODEL=1 node tests/e2e.cjs`。
      `test_models/` にモデルと `tags.csv` があるとき全画像をタグ付けして確認)

### 6. 実機確認

- [x] 新規インストール・旧版からのアップグレード・タグ付け・プロンプト検索・監視を実機で確認
      (2026-12-19 OK。サムネイル・Explorer ドラッグ・単一インスタンスも確認)
- [ ] 自動更新の検知 → ダウンロード → 適用を確認
- [ ] 性能とメモリを再計測 (並列化後) し、`docs/performance.md` へ

## 配布 (F)

- [x] **コード署名**: 見送り (2026-12-19 決定)。未署名の NSIS 版は SmartScreen の警告が出る
- [ ] **ポータブル版** (将来の検討): `userData` を exe の隣に置けるようにする
- [ ] **Microsoft Store 版**: 1.0.1.0 を提出済み (2026-12-10)。Tauri 版 2.0.0.0 の
      `.msix` を作成済みなので、承認状況を確認して提出する。手順は `OWNER_TASKS.md`、
      経緯と申請理由は `docs/store.md`
- [ ] **自動アップデートの実機確認** (Tauri 版): 検知 → `app:downloadUpdate` →
      `app:installUpdate` を NSIS 版で確認する (新しい版を公開して確かめる。`OWNER_TASKS.md`)

## 配布サイズ

2026-12-08 に「配布バイナリが大きい」を課題として上げた。案A (テスト用モデルの除外、
Windows x64 以外のネイティブバイナリの削除、locales の限定、レンダラー依存の
`devDependencies` 化) は実施済みで、残りは下記。効果測定をしてから決める。

案B (WD14 モデルの軽量化) は 2026-12-09 に**見送り**とした。fp16 はファイルだけ半分 (370 →
185 MB) になり出力も完全一致だが、メモリは変わらず CPU の推論は +11%。int8 は 7 倍遅いか、
タグ集合が Jaccard 0.50〜0.67 まで崩れる。数値は `docs/performance.md` の
「WD14 モデルの量子化」にある。小型タガー (MobileNetV3 系) も同じ理由で見送り
- [ ] **案C: Tauri 2 への移行**: 採用決定 (2026-12-18)。移行とリリースの作業計画は
      「Rust/Tauri化」の節に移した (縦切り PoC の実測と結果は `docs/tauri.md`)
- [ ] **案D: .NET (WPF / WinUI 3) の検討**: self-contained + ORT で 75〜120 MB 見込み。
      容量面で案C に劣り、UI も XAML で書き直すため優先度は低い
- [ ] **効果測定の共通条件を決める**: インストーラ / 展開後 / 初回 DL / 起動〜最初の
      サムネイル / タグ付け 1 枚 / RAM。`docs/performance.md` と同じ手順で記録する

## 計測 (実ライブラリが必要)

`BENCH_LIBRARY=<パス>` を渡したときだけ走る。実測値と分析は `docs/performance.md`。

- [ ] 一通り表示した後に再スクロールしたときのサムネイル先読みの効果。初見のスクロール
      (1 画面目と 2 画面目以降) は 2026-12-08 に計測済みで、`thumbs:prefetch` と重なり差は出なかった
- [ ] プロンプト索引化の所要時間と DB 増分 (数千枚)
