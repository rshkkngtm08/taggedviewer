import { existsSync, statSync } from 'fs'
import type { Image, SmartFolder, Tag, TagFilter, TagGroup, Settings } from '../../shared/types'
import { dbManager } from './connection'
import { prepare } from './statements'
import { buildFtsQuery } from '../prompt-search'
import type { PromptFields } from '../prompt-metadata'

const db = () => dbManager.db

// ランダム順はページごとに引き直すと重複・欠落するので、シードごとに一度だけ
// 一時テーブルへ順位を作り、ページをまたいでも同じ並びになるようにする
let randomOrderKey: string | null = null

const ensureRandomOrder = (seed: number) => {
  const database = db()
  const key = `${dbManager.getCurrentLibraryPath() ?? ''}::${seed}`
  if (randomOrderKey === key) {
    const cached = prepare(database, 'SELECT COUNT(*) as count FROM random_order').get() as {
      count: number
    }
    const images = prepare(database, 'SELECT COUNT(*) as count FROM images').get() as {
      count: number
    }
    if (cached.count === images.count) return
  }

  database.exec(
    'CREATE TEMP TABLE IF NOT EXISTS random_order (id INTEGER PRIMARY KEY, rank INTEGER)'
  )
  database.exec('DELETE FROM random_order')
  database.exec(
    'INSERT INTO random_order (id, rank) SELECT id, ROW_NUMBER() OVER (ORDER BY RANDOM()) FROM images'
  )
  randomOrderKey = key
}

// ファイル名だけを取り出す。SQLite に basename はないので、パスから区切り文字を
// 除いた文字集合を rtrim に渡して最後の区切りまでを残し、元のパスから差し引く
const FILE_NAME_SQL = `replace(
          i.filepath,
          rtrim(i.filepath, replace(replace(i.filepath, '/', ''), '\\', '')),
          ''
        )`

export const getOrderByClause = (
  sortBy: string = 'date',
  order: 'asc' | 'desc' = 'desc',
  seed?: number
) => {
  const dir = order === 'asc' ? 'ASC' : 'DESC'
  switch (sortBy) {
    case 'name':
      // 階層のあるライブラリでも表示と並びが一致するよう、ファイル名で並べる
      return `ORDER BY ${FILE_NAME_SQL} ${dir}, i.filepath ${dir}`
    case 'ext':
      // extension は生成列。idx_images_extension (extension, filepath) がそのまま効く
      return `ORDER BY i.extension ${dir}, i.filepath ${dir}`
    case 'random': {
      ensureRandomOrder(Number.isFinite(seed) ? Math.trunc(seed as number) : 1)
      // 未登録の画像 (後から追加されたもの) は最後に回す
      return 'ORDER BY COALESCE((SELECT rank FROM random_order r WHERE r.id = i.id), 2147483647) ASC, i.id ASC'
    }
    case 'date':
    default:
      return `ORDER BY COALESCE(i.file_modified_at, i.scanned_at) ${dir}`
  }
}

// --- タグ一覧のキャッシュ -------------------------------------------------
// タグの件数集計は重いので、書き込み時に明示的に無効化する
let tagsCache: Tag[] | null = null

export function invalidateTagsCache() {
  tagsCache = null
}

const ALL_TAGS_SQL = `
  SELECT t.id, t.name, t.is_favorite, t.is_hidden, COUNT(it.image_id) as count
  FROM tags t
  LEFT JOIN image_tags it ON it.tag_id = t.id
  GROUP BY t.id
  ORDER BY t.is_hidden ASC, t.name ASC
`

export const getAllTags = {
  all: async (): Promise<Tag[]> => {
    if (!tagsCache) tagsCache = prepare(db(), ALL_TAGS_SQL).all() as Tag[]
    return tagsCache
  },
}

// --- 画像 ---------------------------------------------------------------

export const insertImagesBulk = {
  run: async (
    filepaths: string[],
    mtimes?: Record<string, string>
  ): Promise<{ id: number; filepath: string; inserted: boolean; updated: boolean }[]> => {
    const database = db()
    const results: { id: number; filepath: string; inserted: boolean; updated: boolean }[] = []
    const insertStmt = prepare(
      database,
      'INSERT OR IGNORE INTO images (filepath, scanned_at, file_modified_at, processed) VALUES (?, ?, ?, 0)'
    )
    const selectStmt = prepare(database, 'SELECT id FROM images WHERE filepath = ?')
    // 差し替えられた画像は日付とタグを更新する (mtime が変わったら付け直す)
    const updateStmt = prepare(
      database,
      'UPDATE images SET file_modified_at = ?, processed = 0 WHERE id = ? AND file_modified_at IS NOT ?'
    )
    const now = new Date().toISOString()

    database.transaction(() => {
      for (const filepath of filepaths) {
        const mtime = mtimes ? mtimes[filepath] : null
        const res = insertStmt.run(filepath, now, mtime)
        if (res.changes > 0) {
          results.push({
            id: res.lastInsertRowid as number,
            filepath,
            inserted: true,
            updated: false,
          })
          continue
        }

        const existing = selectStmt.get(filepath) as { id: number } | undefined
        if (!existing) continue
        const changed = mtime ? updateStmt.run(mtime, existing.id, mtime).changes > 0 : false
        results.push({ id: existing.id, filepath, inserted: false, updated: changed })
      }
    })()

    if (results.some((r) => r.inserted)) invalidateTagsCache()
    return results
  },
}

export const getUnprocessedImages = {
  /** 未処理を LIMIT で取る (全件をメモリに載せない) */
  batch: async (limit: number): Promise<Image[]> => {
    return prepare(db(), 'SELECT * FROM images WHERE processed = 0 ORDER BY id LIMIT ?').all(
      limit
    ) as Image[]
  },
  count: async (): Promise<number> => {
    const row = prepare(db(), 'SELECT COUNT(*) as count FROM images WHERE processed = 0').get() as {
      count: number
    }
    return row.count
  },
}

export const getAllImages = {
  all: async (
    limit: number = 100,
    offset: number = 0,
    sortBy: string = 'date',
    order: 'asc' | 'desc' = 'desc',
    seed?: number
  ) => {
    const sql = `
      SELECT * FROM images i
      ${getOrderByClause(sortBy, order, seed)}
      LIMIT ? OFFSET ?
    `
    return prepare(db(), sql).all(limit, offset) as Image[]
  },
}

export const getImagesInPathScope = {
  get: async (pattern: string) => {
    return prepare(db(), "SELECT id, filepath FROM images WHERE filepath LIKE ? ESCAPE '!'").all(
      pattern
    ) as Image[]
  },
}

/** レンダラーから来たパスのうち、DB に登録済みのものだけを返す (先読みの許可リスト) */
export const filterRegisteredPaths = {
  run: async (filePaths: string[]): Promise<string[]> => {
    if (filePaths.length === 0) return []
    const database = db()
    const found: string[] = []
    const CHUNK = 500
    for (let i = 0; i < filePaths.length; i += CHUNK) {
      const chunk = filePaths.slice(i, i + CHUNK)
      const placeholders = chunk.map(() => '?').join(',')
      const rows = prepare(
        database,
        `SELECT filepath FROM images WHERE filepath IN (${placeholders})`
      ).all(...chunk) as { filepath: string }[]
      for (const row of rows) found.push(row.filepath)
    }
    return found
  },
}

export const getImageCount = {
  get: async () => {
    const res = prepare(db(), 'SELECT COUNT(*) as count FROM images').get() as any
    return res.count
  },
}

export const deleteImagesBulkByPaths = {
  run: async (filepaths: string[]) => {
    const database = db()
    const getImgStmt = prepare(database, 'SELECT id FROM images WHERE filepath = ?')
    const delTagsStmt = prepare(database, 'DELETE FROM image_tags WHERE image_id = ?')
    const delPromptsStmt = prepare(database, 'DELETE FROM image_prompts WHERE image_id = ?')
    const delImgStmt = prepare(database, 'DELETE FROM images WHERE id = ?')
    let count = 0

    database.transaction(() => {
      for (const filepath of filepaths) {
        const img = getImgStmt.get(filepath) as any
        if (img) {
          delTagsStmt.run(img.id)
          delPromptsStmt.run(img.id)
          delImgStmt.run(img.id)
          count++
        }
      }
    })()

    if (count > 0) invalidateTagsCache()
    return count
  },
}

export const resetProcessed = {
  run: async () => {
    prepare(db(), 'UPDATE images SET processed = 0').run()
  },
}

export const clearDatabase = {
  run: async () => {
    const database = db()
    database.transaction(() => {
      prepare(database, 'DELETE FROM image_tags').run()
      prepare(database, 'DELETE FROM image_prompts').run()
      prepare(database, 'DELETE FROM images').run()
      prepare(database, 'DELETE FROM tags').run()
      prepare(database, 'DELETE FROM tag_group_tags').run()
      prepare(database, 'DELETE FROM tag_groups').run()
      prepare(database, 'DELETE FROM smart_folders').run()
    })()
    invalidateTagsCache()
  },
}

// --- タグ ---------------------------------------------------------------

export const insertTag = {
  run: async (pt: { name: string }) => {
    const database = db()
    const name = pt.name.trim()
    const res = prepare(database, 'INSERT OR IGNORE INTO tags (name) VALUES (?)').run(name)
    invalidateTagsCache()
    if (res.changes > 0) return { lastInsertRowid: res.lastInsertRowid }
    const existing = prepare(database, 'SELECT id FROM tags WHERE name = ?').get(name) as any
    return { lastInsertRowid: existing?.id }
  },
}

export const toggleFavoriteTag = {
  run: async (pt: { id: number }) => {
    const database = db()
    prepare(database, 'UPDATE tags SET is_favorite = 1 - is_favorite WHERE id = ?').run(pt.id)
    invalidateTagsCache()
    return prepare(database, 'SELECT * FROM tags WHERE id = ?').get(pt.id) as Tag
  },
}

export const toggleHiddenTag = {
  run: async (pt: { id: number }) => {
    const database = db()
    prepare(database, 'UPDATE tags SET is_hidden = 1 - is_hidden WHERE id = ?').run(pt.id)
    invalidateTagsCache()
    return prepare(database, 'SELECT * FROM tags WHERE id = ?').get(pt.id) as Tag
  },
}

export const linkImageTagsBulk = {
  run: async (links: { imageId: number; tagId: number }[]) => {
    const database = db()
    const stmt = prepare(
      database,
      'INSERT OR IGNORE INTO image_tags (image_id, tag_id, score) VALUES (?, ?, ?)'
    )
    database.transaction(() => {
      for (const link of links) {
        stmt.run(link.imageId, link.tagId, 1.0)
      }
    })()
    invalidateTagsCache()
  },
}

const uniquePositiveIds = (ids: number[]) =>
  [...new Set(ids)].filter((id) => Number.isInteger(id) && id > 0)

const uniqueTagNames = (names: string[]) => [
  ...new Set(names.map((name) => name.trim()).filter(Boolean)),
]

/** 選択した画像にタグを付ける (手動タグ)。付いた関連の数を返す */
export const addTagsToImages = {
  run: async (pt: { imageIds: number[]; tagNames: string[] }): Promise<number> => {
    const imageIds = uniquePositiveIds(pt.imageIds)
    const tagNames = uniqueTagNames(pt.tagNames)
    if (imageIds.length === 0 || tagNames.length === 0) return 0

    const database = db()
    const insertTagStmt = prepare(database, 'INSERT OR IGNORE INTO tags (name) VALUES (?)')
    const getTagIdStmt = prepare(database, 'SELECT id FROM tags WHERE name = ?')
    const linkStmt = prepare(
      database,
      'INSERT OR IGNORE INTO image_tags (image_id, tag_id, score) VALUES (?, ?, 1.0)'
    )

    let added = 0
    database.transaction(() => {
      const tagIds = tagNames.map((name) => {
        insertTagStmt.run(name)
        return (getTagIdStmt.get(name) as { id: number }).id
      })
      for (const imageId of imageIds) {
        for (const tagId of tagIds) {
          added += linkStmt.run(imageId, tagId).changes
        }
      }
    })()

    invalidateTagsCache()
    return added
  },
}

/** 選択した画像からタグを外す。外した関連の数を返す */
export const removeTagsFromImages = {
  run: async (pt: { imageIds: number[]; tagNames: string[] }): Promise<number> => {
    const imageIds = uniquePositiveIds(pt.imageIds)
    const tagNames = uniqueTagNames(pt.tagNames)
    if (imageIds.length === 0 || tagNames.length === 0) return 0

    const database = db()
    const CHUNK = 500
    let removed = 0

    database.transaction(() => {
      for (let i = 0; i < imageIds.length; i += CHUNK) {
        const chunk = imageIds.slice(i, i + CHUNK)
        const sql = `
          DELETE FROM image_tags
          WHERE image_id IN (${chunk.map(() => '?').join(',')})
            AND tag_id IN (SELECT id FROM tags WHERE name IN (${tagNames.map(() => '?').join(',')}))
        `
        removed += prepare(database, sql).run(...chunk, ...tagNames).changes
      }
    })()

    invalidateTagsCache()
    return removed
  },
}

/** 選択した画像を未タグに戻す (タグは消さず、再度タグ付けさせる) */
export const resetProcessedImages = {
  run: async (imageIds: number[]): Promise<number> => {
    const ids = uniquePositiveIds(imageIds)
    if (ids.length === 0) return 0

    const database = db()
    const CHUNK = 500
    let updated = 0

    database.transaction(() => {
      for (let i = 0; i < ids.length; i += CHUNK) {
        const chunk = ids.slice(i, i + CHUNK)
        const sql = `UPDATE images SET processed = 0 WHERE id IN (${chunk.map(() => '?').join(',')})`
        updated += prepare(database, sql).run(...chunk).changes
      }
    })()

    return updated
  },
}

export const processImageResultsBulk = {
  run: async (imageResults: { imageId: number; tagNames: string[] }[]) => {
    const database = db()
    const insertTagStmt = prepare(database, 'INSERT OR IGNORE INTO tags (name) VALUES (?)')
    const getTagIdStmt = prepare(database, 'SELECT id FROM tags WHERE name = ?')
    const linkStmt = prepare(
      database,
      'INSERT OR IGNORE INTO image_tags (image_id, tag_id, score) VALUES (?, ?, 1.0)'
    )
    const markDoneStmt = prepare(database, 'UPDATE images SET processed = 1 WHERE id = ?')

    // 同じタグ名の SELECT を繰り返さない
    const tagIds = new Map<string, number>()

    database.transaction(() => {
      for (const res of imageResults) {
        for (const rawName of res.tagNames) {
          const name = rawName.trim()
          if (!name) continue

          let tagId = tagIds.get(name)
          if (tagId === undefined) {
            insertTagStmt.run(name)
            const tag = getTagIdStmt.get(name) as { id: number } | undefined
            if (!tag) continue
            tagId = tag.id
            tagIds.set(name, tagId)
          }
          linkStmt.run(res.imageId, tagId)
        }
        markDoneStmt.run(res.imageId)
      }
    })()

    invalidateTagsCache()
  },
}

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

const toImagePage = (rows: (Image & { total: number })[]) => {
  if (rows.length === 0) return { images: [] as Image[], total: 0 }
  const total = rows[0].total
  const images = rows.map((row) => {
    const image = { ...row } as Image & { total?: number }
    delete image.total
    return image as Image
  })
  return { images, total }
}

/** 絞り込みなしの一覧。総件数も同じクエリで返す (件数用の 2 往復目をなくす) */
export const getImagesPage = {
  all: async (
    limit: number = 100,
    offset: number = 0,
    sortBy: string = 'date',
    order: 'asc' | 'desc' = 'desc',
    seed?: number
  ): Promise<{ images: Image[]; total: number }> => {
    const sql = `
      SELECT i.*, COUNT(*) OVER () as total FROM images i
      ${getOrderByClause(sortBy, order, seed)}
      LIMIT ? OFFSET ?
    `
    const rows = prepare(db(), sql).all(limit, offset) as (Image & { total: number })[]
    return toImagePage(rows)
  },
}

export const getImagesByTagFilter = {
  get: async (pt: {
    filter?: Partial<TagFilter>
    limit?: number
    offset?: number
    sortBy?: string
    order?: 'asc' | 'desc'
    /** ランダム順の並びを固定するシード */
    seed?: number
  }): Promise<{ images: Image[]; total: number }> => {
    const filter = normalizeTagFilter(pt.filter)
    const { sql: filterSql, params } = buildTagFilterSql(filter)
    const where = filterSql ? `WHERE 1 = 1\n      ${filterSql}` : ''
    // COUNT(*) OVER () は LIMIT の前に評価されるので、絞り込み全体の件数を
    // 一覧と同じクエリで受け取れる (件数取得の 2 往復目をなくすため)
    const sql = `
      SELECT i.*, COUNT(*) OVER () as total FROM images i
      ${where}
      ${getOrderByClause(pt.sortBy, pt.order, pt.seed)}
      LIMIT ? OFFSET ?
    `
    const rows = prepare(db(), sql).all(...params, pt.limit || 100, pt.offset || 0) as (Image & {
      total: number
    })[]
    return toImagePage(rows)
  },
}

/** すべてのタグを持つ画像だけを返す (従来の AND 絞り込み) */
export const getImagesByTags = {
  get: async (pt: {
    tagNames: string[]
    limit?: number
    offset?: number
    sortBy?: string
    order?: 'asc' | 'desc'
    seed?: number
  }): Promise<{ images: Image[]; total: number }> => {
    if (!pt.tagNames || pt.tagNames.length === 0) return { images: [], total: 0 }
    return getImagesByTagFilter.get({
      filter: { all: pt.tagNames, any: [], none: [] },
      limit: pt.limit,
      offset: pt.offset,
      sortBy: pt.sortBy,
      order: pt.order,
      seed: pt.seed,
    })
  },
}

/** レンダラーから来た ID のパスだけを返す (ファイル操作の対象解決) */
export const getImagePathsByIds = {
  get: async (ids: number[]): Promise<string[]> => {
    const unique = [...new Set(ids.filter((id) => Number.isInteger(id)))]
    if (unique.length === 0) return []

    // SQLite の変数上限 (32,766) を超えないよう 500 件ずつ引く
    const CHUNK_SIZE = 500
    const filepaths: string[] = []
    for (let i = 0; i < unique.length; i += CHUNK_SIZE) {
      const chunk = unique.slice(i, i + CHUNK_SIZE)
      const placeholders = chunk.map(() => '?').join(',')
      const rows = prepare(db(), `SELECT filepath FROM images WHERE id IN (${placeholders})`).all(
        ...chunk
      ) as { filepath: string }[]
      for (const row of rows) filepaths.push(row.filepath)
    }
    return filepaths
  },
}

export const getTagsForImage = {
  get: async (pt: { imageId: number }) => {
    const sql = `
      SELECT t.*, (SELECT COUNT(*) FROM image_tags it2 WHERE it2.tag_id = t.id) as count
      FROM tags t
      JOIN image_tags it ON t.id = it.tag_id
      WHERE it.image_id = ?
      ORDER BY t.is_hidden ASC, t.name ASC
    `
    return prepare(db(), sql).all(pt.imageId) as Tag[]
  },
}

/**
 * 保存済みのタグ条件 (スマートフォルダ) のタグ名を置き換える。
 * 改名・統合に追従させ、条件を空にしないための処理。
 */
const replaceTagNameInSmartFolders = (
  database: ReturnType<typeof db>,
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

/**
 * タグを target へ統合する。リンク・グループ所属・お気に入り/非表示を引き継ぎ、
 * 元のタグ行は削除する。moved は新しく付いた枚数。
 */
export const mergeTags = {
  run: async (pt: {
    sourceId: number
    targetId: number
  }): Promise<{ merged: boolean; moved: number }> => {
    if (pt.sourceId === pt.targetId) return { merged: false, moved: 0 }
    const database = db()
    const getTag = prepare(
      database,
      'SELECT id, name, is_favorite, is_hidden FROM tags WHERE id = ?'
    )
    const source = getTag.get(pt.sourceId) as Tag | undefined
    const target = getTag.get(pt.targetId) as Tag | undefined
    if (!source || !target) return { merged: false, moved: 0 }

    let moved = 0
    database.transaction(() => {
      moved = (
        prepare(
          database,
          `SELECT COUNT(*) as count FROM image_tags it
           WHERE it.tag_id = ?
             AND NOT EXISTS (
               SELECT 1 FROM image_tags x WHERE x.image_id = it.image_id AND x.tag_id = ?
             )`
        ).get(pt.sourceId, pt.targetId) as { count: number }
      ).count

      prepare(
        database,
        `INSERT OR IGNORE INTO image_tags (image_id, tag_id, score)
         SELECT image_id, ?, score FROM image_tags WHERE tag_id = ?`
      ).run(pt.targetId, pt.sourceId)
      prepare(database, 'DELETE FROM image_tags WHERE tag_id = ?').run(pt.sourceId)

      // タググループのメンバーも引き継ぐ (元の行は CASCADE で消えるため先に入れる)
      prepare(
        database,
        `INSERT OR IGNORE INTO tag_group_tags (group_id, tag_id)
         SELECT group_id, ? FROM tag_group_tags WHERE tag_id = ?`
      ).run(pt.targetId, pt.sourceId)

      prepare(database, 'UPDATE tags SET is_favorite = ?, is_hidden = ? WHERE id = ?').run(
        target.is_favorite || source.is_favorite ? 1 : 0,
        target.is_hidden || source.is_hidden ? 1 : 0,
        pt.targetId
      )
      prepare(database, 'DELETE FROM tags WHERE id = ?').run(pt.sourceId)
      replaceTagNameInSmartFolders(database, source.name, target.name)
    })()

    invalidateTagsCache()
    return { merged: true, moved }
  },
}

/** タグ名を変える。既存名との衝突は duplicate として拒否する (統合を使う) */
export const renameTag = {
  run: async (pt: {
    tagId: number
    name: string
  }): Promise<{ success: boolean; reason?: 'invalid' | 'missing' | 'duplicate' }> => {
    const name = pt.name.trim()
    if (!name) return { success: false, reason: 'invalid' }

    const database = db()
    const current = prepare(database, 'SELECT name FROM tags WHERE id = ?').get(pt.tagId) as
      | { name: string }
      | undefined
    if (!current) return { success: false, reason: 'missing' }
    if (current.name === name) return { success: true }

    const duplicate = prepare(database, 'SELECT id FROM tags WHERE name = ?').get(name) as
      | { id: number }
      | undefined
    if (duplicate) return { success: false, reason: 'duplicate' }

    database.transaction(() => {
      prepare(database, 'UPDATE tags SET name = ? WHERE id = ?').run(name, pt.tagId)
      replaceTagNameInSmartFolders(database, current.name, name)
    })()
    invalidateTagsCache()
    return { success: true }
  },
}

// --- プロンプト検索 ------------------------------------------------------

export const getUnindexedImageFiles = {
  /** afterId より後ろの未索引を返す (バッチごとに先頭から全走査しない) */
  get: async (limit: number, afterId = 0): Promise<{ id: number; filepath: string }[]> => {
    const sql = `
      SELECT i.id, i.filepath FROM images i
      WHERE i.id > ? AND NOT EXISTS (
        SELECT 1 FROM image_prompts p WHERE p.image_id = i.id AND p.indexed_at IS NOT NULL
      )
      ORDER BY i.id
      LIMIT ?
    `
    return prepare(db(), sql).all(afterId, limit) as { id: number; filepath: string }[]
  },
}

export const countUnindexedImages = {
  get: async (): Promise<number> => {
    const sql = `
      SELECT COUNT(*) as count FROM images i
      WHERE NOT EXISTS (
        SELECT 1 FROM image_prompts p WHERE p.image_id = i.id AND p.indexed_at IS NOT NULL
      )
    `
    const row = prepare(db(), sql).get() as { count: number }
    return row.count
  },
}

export const saveImagePrompts = {
  run: async (
    rows: { imageId: number; fields: PromptFields; indexedAt?: string | null }[]
  ): Promise<void> => {
    if (rows.length === 0) return
    const database = db()
    const stmt = prepare(
      database,
      `INSERT INTO image_prompts (image_id, prompt, negative, model, seed, raw, indexed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(image_id) DO UPDATE SET
         prompt = excluded.prompt,
         negative = excluded.negative,
         model = excluded.model,
         seed = excluded.seed,
         raw = excluded.raw,
         indexed_at = excluded.indexed_at`
    )
    const now = new Date().toISOString()

    database.transaction(() => {
      for (const row of rows) {
        stmt.run(
          row.imageId,
          row.fields.prompt,
          row.fields.negative,
          row.fields.model,
          row.fields.seed,
          row.fields.raw,
          row.indexedAt === undefined ? now : row.indexedAt
        )
      }
    })()
  },
}

export const searchImagesByPrompt = {
  get: async (pt: {
    query: string
    /** 指定すると、タグ条件 (AND / OR / NOT) も満たす画像だけに絞る */
    filter?: Partial<TagFilter>
    limit?: number
    offset?: number
    sortBy?: string
    order?: 'asc' | 'desc'
    seed?: number
  }): Promise<{ images: Image[]; total: number }> => {
    const match = buildFtsQuery(pt.query)
    if (!match) return { images: [], total: 0 }

    const { sql: filterSql, params: filterParams } = buildTagFilterSql(
      normalizeTagFilter(pt.filter)
    )

    const sql = `
      SELECT i.*, COUNT(*) OVER () as total FROM images i
      JOIN image_prompt_fts ON image_prompt_fts.rowid = i.id
      WHERE image_prompt_fts MATCH ?
      ${filterSql}
      ${getOrderByClause(pt.sortBy, pt.order, pt.seed)}
      LIMIT ? OFFSET ?
    `

    let rows: (Image & { total: number })[]
    try {
      rows = prepare(db(), sql).all(
        match,
        ...filterParams,
        pt.limit || 100,
        pt.offset || 0
      ) as (Image & {
        total: number
      })[]
    } catch (err) {
      // FTS5 が使えない環境では検索だけ無効にする
      console.error('[DB] Prompt search failed:', err)
      return { images: [], total: 0 }
    }

    if (rows.length === 0) return { images: [], total: 0 }

    const total = rows[0].total
    const images = rows.map((row) => {
      const image = { ...row } as Image & { total?: number }
      delete image.total
      return image as Image
    })
    return { images, total }
  },
}

export const getPromptForImage = {
  get: async (imageId: number) => {
    const sql = `
      SELECT image_id, prompt, negative, model, seed, indexed_at
      FROM image_prompts WHERE image_id = ?
    `
    return (prepare(db(), sql).get(imageId) as any) ?? null
  },
}

// --- 設定 ---------------------------------------------------------------

export const getSettings = {
  get: async (): Promise<Settings> => {
    const database = db()
    const getValue = (key: string) =>
      prepare(database, 'SELECT value FROM settings WHERE key = ?').get(key) as
        | { value: string }
        | undefined

    // 1 つの値が壊れても設定全体の読み込みを止めない (キーごとに既定値へ)
    const read = <T>(key: string, fallback: T): T => {
      const row = getValue(key)
      if (!row) return fallback
      try {
        return JSON.parse(row.value) as T
      } catch (err) {
        console.error(`[DB] Invalid setting value for ${key}; using the default`, err)
        return fallback
      }
    }

    return {
      threadCount: read('threadCount', 2),
      language: read('language', 'en'),
      libraryPath: read<string | undefined>('libraryPath', undefined),
      watchEnabled: read('watchEnabled', false),
      thumbnailQuality: read<string>('thumbnailQuality', 'fast') === 'high' ? 'high' : 'fast',
      slideshowInterval: read('slideshowInterval', 5),
      slideshowLoop: read('slideshowLoop', true),
      slideshowShuffle: read('slideshowShuffle', false),
    }
  },
}

export const updateSettings = {
  run: async (settings: Partial<Settings>) => {
    const database = db()
    const upsert = prepare(database, 'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    for (const key of [
      'threadCount',
      'language',
      'libraryPath',
      'watchEnabled',
      'thumbnailQuality',
      'slideshowInterval',
      'slideshowLoop',
      'slideshowShuffle',
    ] as const) {
      if (settings[key] !== undefined) upsert.run(key, JSON.stringify(settings[key]))
    }
    return getSettings.get()
  },
}

// --- タググループ -------------------------------------------------------

export const createTagGroup = {
  run: async (pt: { name: string; tagIds: number[] }) => {
    const database = db()
    const insertGroup = prepare(database, 'INSERT INTO tag_groups (name) VALUES (?)')
    const insertLink = prepare(
      database,
      'INSERT INTO tag_group_tags (group_id, tag_id) VALUES (?, ?)'
    )

    database.transaction(() => {
      const res = insertGroup.run(pt.name)
      for (const tagId of pt.tagIds) insertLink.run(res.lastInsertRowid, tagId)
    })()

    return getAllTagGroups.get()
  },
}

export const updateTagGroup = {
  run: async (pt: { id: number; name: string; tagIds: number[] }) => {
    const database = db()
    const updateGroup = prepare(database, 'UPDATE tag_groups SET name = ? WHERE id = ?')
    const deleteLinks = prepare(database, 'DELETE FROM tag_group_tags WHERE group_id = ?')
    const insertLink = prepare(
      database,
      'INSERT INTO tag_group_tags (group_id, tag_id) VALUES (?, ?)'
    )

    database.transaction(() => {
      updateGroup.run(pt.name, pt.id)
      deleteLinks.run(pt.id)
      for (const tagId of pt.tagIds) insertLink.run(pt.id, tagId)
    })()

    return getAllTagGroups.get()
  },
}

export const deleteTagGroup = {
  run: async (pt: { id: number }) => {
    prepare(db(), 'DELETE FROM tag_groups WHERE id = ?').run(pt.id)
    return getAllTagGroups.get()
  },
}

export const getAllTagGroups = {
  // グループ数だけクエリを投げず、1 回の JOIN で組み立てる
  get: async (): Promise<TagGroup[]> => {
    const rows = prepare(
      db(),
      `SELECT g.id AS group_id, g.name AS group_name,
              t.id, t.name, t.is_favorite, t.is_hidden
       FROM tag_groups g
       LEFT JOIN tag_group_tags tgt ON tgt.group_id = g.id
       LEFT JOIN tags t ON t.id = tgt.tag_id
       ORDER BY g.name ASC, t.name ASC`
    ).all() as {
      group_id: number
      group_name: string
      id: number | null
      name: string | null
      is_favorite: number | null
      is_hidden: number | null
    }[]

    const groups: TagGroup[] = []
    for (const row of rows) {
      let group = groups[groups.length - 1]
      if (!group || group.id !== row.group_id) {
        group = { id: row.group_id, name: row.group_name, tags: [] }
        groups.push(group)
      }
      if (row.id === null) continue
      group.tags.push({
        id: row.id,
        name: row.name as string,
        is_favorite: !!row.is_favorite,
        is_hidden: !!row.is_hidden,
      })
    }
    return groups
  },
}

// --- スマートフォルダ (タグ条件の保存) -----------------------------------

export const getSmartFolders = {
  get: async (): Promise<SmartFolder[]> => {
    const rows = prepare(
      db(),
      'SELECT id, name, filter FROM smart_folders ORDER BY name ASC'
    ).all() as {
      id: number
      name: string
      filter: string
    }[]
    return rows.map((row) => {
      let filter: TagFilter = { all: [], any: [], none: [] }
      try {
        filter = normalizeTagFilter(JSON.parse(row.filter))
      } catch {
        // 壊れた条件は空として扱う (一覧は消さない)
      }
      return { id: row.id, name: row.name, filter }
    })
  },
}

export const saveSmartFolder = {
  run: async (pt: { name: string; filter: Partial<TagFilter> }): Promise<SmartFolder[]> => {
    const name = pt.name.trim()
    if (!name) throw new Error('smart folder name is required')
    prepare(
      db(),
      `INSERT INTO smart_folders (name, filter, created_at) VALUES (?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET filter = excluded.filter`
    ).run(name, JSON.stringify(normalizeTagFilter(pt.filter)), new Date().toISOString())
    return getSmartFolders.get()
  },
}

export const deleteSmartFolder = {
  run: async (id: number): Promise<SmartFolder[]> => {
    prepare(db(), 'DELETE FROM smart_folders WHERE id = ?').run(id)
    return getSmartFolders.get()
  },
}

// --- メンテナンス -------------------------------------------------------

export const backfillFileDates = {
  run: async () => {
    const database = db()
    const images = prepare(
      database,
      'SELECT id, filepath FROM images WHERE file_modified_at IS NULL'
    ).all() as Image[]
    if (images.length === 0) return { count: 0 }

    const updateStmt = prepare(database, 'UPDATE images SET file_modified_at = ? WHERE id = ?')
    let updated = 0

    const BATCH_SIZE = 100
    for (let i = 0; i < images.length; i += BATCH_SIZE) {
      const batch = images.slice(i, i + BATCH_SIZE)
      database.transaction(() => {
        for (const img of batch) {
          try {
            if (existsSync(img.filepath)) {
              updateStmt.run(statSync(img.filepath).mtime.toISOString(), img.id)
              updated++
            }
          } catch {
            // 見つからないファイルは無視
          }
        }
      })()
      await new Promise((resolve) => setImmediate(resolve))
    }
    return { count: updated }
  },
}
