import { existsSync, statSync } from 'fs'
import type { Image, Tag, TagGroup, Settings } from '../../shared/types'
import { dbManager } from './connection'
import { prepare } from './statements'

const db = () => dbManager.db

export const getOrderByClause = (sortBy: string = 'date', order: 'asc' | 'desc' = 'desc') => {
  const dir = order === 'asc' ? 'ASC' : 'DESC'
  switch (sortBy) {
    case 'name':
      return `ORDER BY i.filepath ${dir}`
    case 'ext':
      // extension は生成列。idx_images_extension (extension, filepath) がそのまま効く
      return `ORDER BY i.extension ${dir}, i.filepath ${dir}`
    case 'random':
      return 'ORDER BY RANDOM()'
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
  run: async (filepaths: string[], mtimes?: Record<string, string>) => {
    const database = db()
    const results: { id: number; filepath: string; inserted: boolean }[] = []
    const insertStmt = prepare(
      database,
      'INSERT OR IGNORE INTO images (filepath, scanned_at, file_modified_at, processed) VALUES (?, ?, ?, 0)'
    )
    const selectStmt = prepare(database, 'SELECT id FROM images WHERE filepath = ?')
    const now = new Date().toISOString()

    database.transaction(() => {
      for (const filepath of filepaths) {
        const mtime = mtimes ? mtimes[filepath] : null
        const res = insertStmt.run(filepath, now, mtime)
        if (res.changes > 0) {
          results.push({ id: res.lastInsertRowid as number, filepath, inserted: true })
        } else {
          const existing = selectStmt.get(filepath) as { id: number } | undefined
          if (existing) results.push({ id: existing.id, filepath, inserted: false })
        }
      }
    })()

    if (results.some((r) => r.inserted)) invalidateTagsCache()
    return results
  },
}

export const getUnprocessedImages = {
  get: async (): Promise<Image[]> => {
    return prepare(db(), 'SELECT * FROM images WHERE processed = 0').all() as Image[]
  },
}

export const getAllImages = {
  all: async (
    limit: number = 100,
    offset: number = 0,
    sortBy: string = 'date',
    order: 'asc' | 'desc' = 'desc'
  ) => {
    const sql = `
      SELECT * FROM images i
      ${getOrderByClause(sortBy, order)}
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
    const delImgStmt = prepare(database, 'DELETE FROM images WHERE id = ?')
    let count = 0

    database.transaction(() => {
      for (const filepath of filepaths) {
        const img = getImgStmt.get(filepath) as any
        if (img) {
          delTagsStmt.run(img.id)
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
      prepare(database, 'DELETE FROM images').run()
      prepare(database, 'DELETE FROM tags').run()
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

export const getImagesByTags = {
  get: async (pt: {
    tagNames: string[]
    limit?: number
    offset?: number
    sortBy?: string
    order?: 'asc' | 'desc'
  }): Promise<{ images: Image[]; total: number }> => {
    if (!pt.tagNames || pt.tagNames.length === 0) return { images: [], total: 0 }

    const placeholders = pt.tagNames.map(() => '?').join(',')
    // COUNT(*) OVER () は LIMIT の前に評価されるので、絞り込み全体の件数を
    // 一覧と同じクエリで受け取れる (件数取得の 2 往復目をなくすため)
    const sql = `
      SELECT i.*, COUNT(*) OVER () as total FROM images i
      JOIN image_tags it ON i.id = it.image_id
      JOIN tags t ON it.tag_id = t.id
      WHERE t.name IN (${placeholders})
      GROUP BY i.id
      HAVING COUNT(DISTINCT t.id) = ?
      ${getOrderByClause(pt.sortBy, pt.order)}
      LIMIT ? OFFSET ?
    `
    const rows = prepare(db(), sql).all(
      ...pt.tagNames,
      pt.tagNames.length,
      pt.limit || 100,
      pt.offset || 0
    ) as (Image & { total: number })[]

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

// --- 設定 ---------------------------------------------------------------

export const getSettings = {
  get: async (): Promise<Settings> => {
    const database = db()
    const getValue = (key: string) =>
      prepare(database, 'SELECT value FROM settings WHERE key = ?').get(key) as any

    const threadRow = getValue('threadCount')
    const langRow = getValue('language')
    const libRow = getValue('libraryPath')
    const watchRow = getValue('watchEnabled')
    const qualityRow = getValue('thumbnailQuality')

    return {
      threadCount: threadRow ? JSON.parse(threadRow.value) : 2,
      language: langRow ? JSON.parse(langRow.value) : 'en',
      libraryPath: libRow ? JSON.parse(libRow.value) : undefined,
      watchEnabled: watchRow ? JSON.parse(watchRow.value) : false,
      thumbnailQuality: qualityRow && JSON.parse(qualityRow.value) === 'high' ? 'high' : 'fast',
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
  get: async (): Promise<TagGroup[]> => {
    const database = db()
    const groups = prepare(database, 'SELECT * FROM tag_groups ORDER BY name ASC').all() as any[]
    const tagsForGroup = prepare(
      database,
      `SELECT t.* FROM tags t
       JOIN tag_group_tags tgt ON t.id = tgt.tag_id
       WHERE tgt.group_id = ?
       ORDER BY t.name ASC`
    )

    return groups.map((group) => ({
      ...group,
      tags: tagsForGroup.all(group.id) as Tag[],
    }))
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
