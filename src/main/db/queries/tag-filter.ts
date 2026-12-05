import type { TagFilter } from '../../../shared/types'
import type { dbManager } from '../connection'
import { prepare } from '../statements'

/** タグ条件を正規化する (前後の空白と重複を除く) */
export const normalizeTagFilter = (filter?: Partial<TagFilter> | null): TagFilter => {
  const clean = (names?: string[]) => {
    const unique: string[] = []
    for (const name of names ?? []) {
      const trimmed = name.trim()
      if (trimmed && !unique.includes(trimmed)) unique.push(trimmed)
    }
    return unique
  }
  return { all: clean(filter?.all), any: clean(filter?.any), none: clean(filter?.none) }
}

export const isEmptyTagFilter = (filter: TagFilter) =>
  filter.all.length === 0 && filter.any.length === 0 && filter.none.length === 0

/** タグ条件を `images i` に対する WHERE 断片にする。params は SQL の ? と同じ順 */
export const buildTagFilterSql = (filter: TagFilter): { sql: string; params: string[] } => {
  const parts: string[] = []
  const params: string[] = []
  const placeholders = (names: string[]) => names.map(() => '?').join(',')
  const exists = (operator: 'EXISTS' | 'NOT EXISTS', names: string[]) =>
    `AND ${operator} (SELECT 1 FROM image_tags it JOIN tags t ON it.tag_id = t.id
        WHERE it.image_id = i.id AND t.name IN (${placeholders(names)}))`

  for (const name of filter.all) {
    parts.push(exists('EXISTS', [name]))
    params.push(name)
  }
  if (filter.any.length > 0) {
    parts.push(exists('EXISTS', filter.any))
    params.push(...filter.any)
  }
  if (filter.none.length > 0) {
    parts.push(exists('NOT EXISTS', filter.none))
    params.push(...filter.none)
  }
  return { sql: parts.join('\n      '), params }
}

/**
 * 保存済みのタグ条件 (スマートフォルダ) のタグ名を置き換える。
 * 改名・統合に追従させ、条件を空にしないための処理。
 */
export const replaceTagNameInSmartFolders = (
  database: ReturnType<typeof dbManager.db>,
  from: string,
  to: string
) => {
  if (from === to) return
  const rows = prepare(database, 'SELECT id, filter FROM smart_folders').all() as {
    id: number
    filter: string
  }[]
  if (rows.length === 0) return

  const update = prepare(database, 'UPDATE smart_folders SET filter = ? WHERE id = ?')
  const replace = (names: string[]) => names.map((name) => (name === from ? to : name))

  for (const row of rows) {
    let filter: TagFilter
    try {
      filter = normalizeTagFilter(JSON.parse(row.filter))
    } catch {
      continue
    }
    const next = normalizeTagFilter({
      all: replace(filter.all),
      any: replace(filter.any),
      none: replace(filter.none),
    })
    if (JSON.stringify(next) !== JSON.stringify(filter)) {
      update.run(JSON.stringify(next), row.id)
    }
  }
}
