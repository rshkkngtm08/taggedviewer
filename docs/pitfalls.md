# 開発時の落とし穴

## SQLite の LIKE と Windows パス

エスケープ文字には `!` を使う。`\` は Windows のパス区切りと衝突し、パターン側の二重化を
忘れやすい。`src/main/db/sync.ts` の `escapeLike` は `!` `%` `_` を `!` でエスケープし、
`pathScopePattern` がライブラリのパスに区切り文字を足してから `%` を付ける。
`D:\images` が `D:\images_old` に一致しないのはこの区切りのおかげ。

```ts
const escapeLike = (str: string) => str.replace(/[!%_]/g, '!$&')
db.prepare("SELECT id, filepath FROM images WHERE filepath LIKE ? ESCAPE '!'").all(pattern)
```

## Prettier の "Delete CR"

`.gitattributes` は `* text=auto eol=lf`。CRLF が混ざると Prettier が削除差分を出す。

- `npm run format` または `npm run lint -- --fix` を先に実行する
- エディタ側で CRLF を保存しない。改行コードを手で変換しない

## `useEffect` 内の async

`useEffect` のコールバックを `async` にしない。自己実行の非同期関数にするか、
依存を明示したコールバックから呼ぶ。

## ネイティブモジュール (better-sqlite3 / sharp / onnxruntime-node)

- `electron-vite.config.ts` の `rollupOptions.external` に入れる
- `electron-builder.yml` の `asarUnpack` に対象を追加する
  (`onnxruntime-node/bin`、`sharp/vendor`)
- どちらかを忘れるとパッケージ版だけ `MODULE_NOT_FOUND` になる

`tests/db*.test.ts` は better-sqlite3 を Node 上で直接ロードする。v13 は Node-API の
プリビルドを同梱しているため、`postinstall` の `electron-builder install-app-deps` 後でも
Electron / Node の双方で動く。各テストは `os.tmpdir()` に作ったライブラリへ
`dbManager.connect` してから実行し、`afterAll` で `close` と削除を行う。接続しないと
`Database not connected` で落ちる (`vitest.config.ts` からは `tests/e2e/**` のみ除外)。

## IPC ハンドラの登録

`setupIPC` は最初のウィンドウでハンドラ登録と DB 初期化を行い、2 回目以降は
`currentWindow` を差し替えて即 return する。ウィンドウを再生成しても `ipcMain.handle` を
二重登録しないが、ハンドラ内では引数ではなく `currentWindow` を参照すること。

## `media://` のアクセス制限

`media://` は DB の `images` に登録済みのパスだけを返す (拡張子も画像に限定)。
スキャン結果を DB に入れる前に描画しようとすると 403 になるので、
`addFilesInBatches` の完了後に一覧を更新する。

Windows では URL のホストが小文字化される (`media://e/...`)。そのまま DB の `E:\...` と比較すると
不一致で 403 になるため、`src/main/media-path.ts` の `normalizeMediaFilePath` で
ドライブレターを大文字に戻してから照合する。パス変換を変えるときは必ずここを通す。

## UtilityProcess のワーカーモード

- `src/main/index.ts` で `electron` の `app` などをトップレベル import しない
- ワーカーのスクリプトは `out/main/index.js` を自前で fork する。開発時は
  `process.cwd()/out/main/index.js`、パッケージ時は `__dirname/index.js`
- ビルド前に `out/` が無いと `integrity.test.ts` が失敗する

## `media://` と Windows のドライブパス

URL は `lib/media.ts` の `mediaUrl` が組み立てる。`encodeURI` では `#` と `?` が残って
フラグメント / クエリ扱いになるため、パスを `/` で分けてセグメント単位で
`encodeURIComponent` し、ドライブのコロンだけ戻す。
`main-app.ts` 側でホスト名 (`C:`) を復元し、先頭の `/` を落として `normalize` する。
パスの組み立てを変えるときはこの両方を確認する。

## タグ絞り込みは AND / OR / NOT

一覧は `getImagesByTagFilter` が `{all, any, none}` を受け取り、`all` はタグごとの `EXISTS`、
`any` は `IN`、`none` は `NOT EXISTS` で判定して AND でつなぐ。旧来の `getImagesByTags` は
`all` だけの条件に委譲する。総件数は `COUNT(*) OVER ()` で一覧と同じクエリから返る。

## サムネイルキャッシュ

キャッシュキーはファイルパスと元画像のサイズ・mtime のハッシュ。差し替えた画像に古い
サムネイルは返さない。1 枚 1 ファイルで、容量 (既定 512 MB) を超えたら最後に使われたのが
古いものから消す。`<userData>/thumbnails/` を消せば再生成される。

## リリースの publish 先

`electron-builder.yml` の `publish.owner` / `repo` が配布先。リポジトリを移したらここも直す
(旧 owner のままだと、Release ワークフローは旧リポジトリへ上げようとして publish 段階で失敗する)。
`--publish always` が作るのはドラフトで、公開するまで `releases/latest` には出ない。アプリの
更新チェックは latest を引くので、ドラフトのままでは「更新なし」になる。

## Microsoft Store (appx) のパッケージ

`appx` の `identityName` / `publisher` / `publisherDisplayName` は YAML から直接読まれ、
`${env.X}` のマクロは展開されない。Partner Center の identity は直書きする。証明書を渡さないと
「Windows Store only build」として未署名の `.appx` を作る (Store が再署名する)。MSIX のバージョンは
`Major.Minor.Build.Revision` で Major が 0 にできないため、`package.json` が 0.x のままだと
提出できない。`tests/packaging.test.ts` が identity と `dist:store` を見張っている。

## リリース CI の依存インストール

`node_modules` をキャッシュしてヒット時は `npm ci` を飛ばすため、`postinstall` の
`electron-builder install-app-deps` も走らない (ネイティブモジュールはキャッシュ側を使う)。
`npm ci` には `package-lock.json` と `package.json` の同期が必要なので、依存を変えたら lock も
コミットする。キャッシュのキーは両ファイルのハッシュなので、変えれば入れ直される。

## ライブラリ切替

`lib:open` は DB を閉じる前に `stopBackgroundTasks` で監視・キュー・遅延同期を止め、最後に
ウィンドウをリロードする。停止を忘れると前のライブラリへ書き込む。別のライブラリへ
切り替えるときも `lib:open` にパスを渡す。
