import type { Image, TagFilter } from '../../../shared/types'
import { dbManager } from '../connection'
import { prepare } from '../statements'
import { toImagePage, type ImagePage } from './image-page'
import { getOrderByClause } from './order'
import { buildTagFilterSql, normalizeTagFilter } from './tag-filter'
import { invalidateTagsCache } from './tags'

const db = () => dbManager.db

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

/** 絞り込みなしの一覧。総件数も同じクエリで返す (件数用の 2 往復目をなくす) */
export const getImagesPage = {
  all: async (
    limit: number = 100,
    offset: number = 0,
    sortBy: string = 'date',
    order: 'asc' | 'desc' = 'desc',
    seed?: number
  ): Promise<ImagePage> => {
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
  }): Promise<ImagePage> => {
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
  }): Promise<ImagePage> => {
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
    const res = prepare(db(), 'SELECT COUNT(*) as count FROM images').get() as { count: number }
    return res.count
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
        const img = getImgStmt.get(filepath) as { id: number } | undefined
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
