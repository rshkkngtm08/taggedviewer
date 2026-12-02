# パフォーマンス (実装済み)

大量の画像を管理するライブラリで起動が数十秒〜数分待たされる問題に対し、0.3.0 で
3 フェーズの改善を実装した。2026-12-02 の監査でさらに DB とフロントの無駄を削った。
本書は現状の仕様だけを書く。経緯は `CHANGELOG.md`。

## 実装済みの内容

| 課題                                         | 対応                                                              | 場所                                |
| :------------------------------------------- | :---------------------------------------------------------------- | :---------------------------------- |
| 起動時に `scan:resume` を await して UI 停止  | `await` せずバックグラウンドでキックする                          | `src/renderer/src/App.tsx`          |
| 日付ソートで全件テンポラリソート             | 式インデックス `idx_images_date` を追加                            | `src/main/db/schema.ts`             |
| タグ集計の相関サブクエリ                     | `LEFT JOIN` + `GROUP BY` に変更                                    | `src/main/db/queries.ts`            |
| ディレクトリ判定の `stat` 直列               | `readdir({ withFileTypes: true })` と隠しディレクトリのスキップ    | `src/main/scanner.ts`               |
| 画像 `stat` の直列実行                       | 32 件ずつの並行取得                                                | `src/main/scanner.ts`               |
| サブディレクトリの逐次走査                   | 4 並行で再帰                                       | `src/main/scanner.ts`               |
| 同期時の無駄スリープ・1 件 SELECT            | `setImmediate` のみ、500 件バッチの `addFilesInBatches`            | `src/main/db/sync.ts`               |
| 削除処理の 1 件トランザクション             | 500 件ずつの一括削除トランザクション                               | `src/main/db/sync.ts`               |
| 起動直後の全ライブラリ同期                   | `did-finish-load` の 3 秒後に遅延実行                              | `src/main/ipc.ts` (`checkAutoSync`) |
| 進捗イベントごとの全件再取得                 | 2 秒スロットル + 完了時のみ即時再取得                              | `src/renderer/src/hooks/useIpc.ts`  |
| 処理状況が見えない                           | ステータスバーに scanning / tagging の進捗を 1 行表示              | `ScanningProgress.tsx`              |

### 2026-12-02 の追加改善

| 課題                                   | 対応                                                                 | 場所                          |
| :------------------------------------- | :------------------------------------------------------------------- | :---------------------------- |
| 呼び出しごとに `prepare`               | 接続インスタンス単位のステートメントキャッシュ (`WeakMap`)           | `src/main/db/statements.ts`   |
| 画像登録の 1 件ずつ SELECT + INSERT    | `INSERT OR IGNORE` + 既存時のみ SELECT                                | `src/main/db/queries.ts`      |
| タグ付け結果のタグごと SELECT          | トランザクション内でタグ ID をメモ化                                  | `src/main/db/queries.ts`      |
| ページ追加ごとの全タグ集計             | 初回読み込みとスキャン完了時のみ取得 + 件数キャッシュ                 | `src/main/db/queries.ts`      |
| キュー監視の 500ms ポーリング          | 単純なワーカープール (`Promise.all`) に置き換え                       | `src/main/services/QueueService.ts` |
| サムネイルの同期書き込み               | `fs/promises` に変更                                                 | `src/main/main-app.ts`        |
| スライドショーの毎フレーム再描画       | `setTimeout` + CSS アニメーション                                     | `Slideshow.tsx`、`index.css`  |
| 監視の削除が 1 件ずつ                 | バルク削除 + `mtime` 付き登録                                         | `WatcherService.ts`           |

## 現在の挙動

- 既存 DB があれば、ウィンドウ表示直後に一覧を描画する。同期とタグ付けはその裏で進む
- 起動時の同期は `watchEnabled` が有効なときだけ、`did-finish-load` の 3 秒後に始まる
- キューは 200ms、レンダラーの再取得は 2 秒で間引く。完了時は即時に反映する
- 同期は 500 件単位で進捗を送り、`setImmediate` でイベントループに制御を返す
- タグ付けの並列数は設定値 (`threadCount`) で、単一ワーカーへの同時投入数になる
  (ONNX の推論自体はワーカー内で直列)

## 現状のボトルネック候補

次のチューニング対象。着手前に必ず計測する (`TODO.md` の「パフォーマンス」)。

- タグサイドバーの描画: 数千タグのライブラリでは再描画に数秒かかり、操作が詰まる (E2E で観測)
- サムネイル生成: `sharp` がメインプロセスで動く。スクロール中は生成と描画が競合する
- 同期の進捗イベント: 500 件ごとに送るため、件数が多いとレンダラーの再描画が増える

## 計測

- 実測値は未記録。変更時は同一ライブラリ・同一条件で「起動 → 最初の画像表示」と
  「同期完了」の時刻をログから比較する。まず計測スクリプトを用意し、結果をこの節に追記する
- 確認できるログ: `[DB] Scanned ...`、`[DB] Library sync completed ...`、
  `[QueueService] Found ... unprocessed images`。本番ビルドでは既定で出力しない
  (`TAGGEDVIEWER_DEBUG=1` で有効)
- 退行の見どころ: `getAllImages` のソート、`getAllTags` の集計、`scanDirectory` の並行度、
  レンダラーの `loadData` 呼び出し回数

## 触るときの注意

- `idx_images_date` は式インデックス。`ORDER BY` の式を変えるならインデックスも合わせる
- `insertImagesBulk` のバッチサイズ (500) を変えると進捗イベントの粒度も変わる
- 遅延同期のタイマーは `ipc.ts` の `stopBackgroundTasks` で必ず止める。ライブラリ切替時に残すと
  前のライブラリを同期してしまう
- 進捗の間引きを外すと、数万枚のライブラリで IPC と DB クエリが増えて逆に遅くなる
- タグ一覧のキャッシュは書き込み側で `invalidateTagsCache()` を呼ぶこと。呼び忘れると
  サイドバーの件数が古いままになる
