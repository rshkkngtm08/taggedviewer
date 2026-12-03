/**
 * prepare 済みステートメントのキャッシュ。
 * 接続 (db インスタンス) ごとに保持し、再接続時は WeakMap ごと破棄される。
 */
const cache = new WeakMap<object, Map<string, any>>()

export function prepare(db: any, sql: string): any {
  let statements = cache.get(db)
  if (!statements) {
    statements = new Map()
    cache.set(db, statements)
  }
  let statement = statements.get(sql)
  if (!statement) {
    statement = db.prepare(sql)
    statements.set(sql, statement)
  }
  return statement
}
