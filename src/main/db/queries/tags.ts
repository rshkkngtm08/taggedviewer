import type { Tag } from '../../../shared/types'
import { dbManager } from '../connection'
import { prepare } from '../statements'
import { replaceTagNameInSmartFolders } from './tag-filter'

const db = () => dbManager.db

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

export const insertTag = {
  run: async (pt: { name: string }) => {
    const database = db()
    const name = pt.name.trim()
    const res = prepare(database, 'INSERT OR IGNORE INTO tags (name) VALUES (?)').run(name)
    invalidateTagsCache()
    if (res.changes > 0) return { lastInsertRowid: res.lastInsertRowid }
    const existing = prepare(database, 'SELECT id FROM tags WHERE name = ?').get(name) as
      | { id: number }
      | undefined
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
