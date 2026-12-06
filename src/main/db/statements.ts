/**
 * prepare 済みステートメントのキャッシュ。
 * 接続 (db インスタンス) ごとに保持し、再接続時は WeakMap ごと破棄される。
 */

/** better-sqlite3 の接続。`require` で読み込んでいるので型だけここで作る */
type BetterSqlite3Module = typeof import('better-sqlite3')
export type SqliteDatabase = InstanceType<BetterSqlite3Module>

/** 実行結果。better-sqlite3 の `RunResult` と同じ形 */
export type SqliteRunResult = { changes: number; lastInsertRowid: number | bigint }

/**
 * prepare 済みステートメント。行の形は SQL からは決まらないので `unknown` で返し、
 * 呼び出し側で確かめる。
 */
export interface SqliteStatement {
  run(...params: unknown[]): SqliteRunResult
  get(...params: unknown[]): unknown
  all(...params: unknown[]): unknown[]
}

/** ステートメントを作れるもの。テストの偽物もこの形なら渡せる */
type PrepareTarget = { prepare(sql: string): unknown }

const cache = new WeakMap<PrepareTarget, Map<string, SqliteStatement>>()

export function prepare(db: PrepareTarget, sql: string): SqliteStatement {
  let statements = cache.get(db)
  if (!statements) {
    statements = new Map()
    cache.set(db, statements)
  }
  let statement = statements.get(sql)
  if (!statement) {
    statement = db.prepare(sql) as SqliteStatement
    statements.set(sql, statement)
  }
  return statement
}
