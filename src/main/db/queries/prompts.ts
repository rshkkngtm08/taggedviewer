import type { Image, TagFilter } from '../../../shared/types'
import type { PromptFields } from '../../prompt-metadata'
import { buildFtsQuery } from '../../prompt-search'
import { dbManager } from '../connection'
import { prepare } from '../statements'
import { toImagePage, type ImagePage } from './image-page'
import { getOrderByClause } from './order'
import { buildTagFilterSql, normalizeTagFilter } from './tag-filter'

const db = () => dbManager.db

export interface ImagePromptRow {
  image_id: number
  prompt: string
  negative: string
  model: string
  seed: string
  indexed_at: string | null
}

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
  }): Promise<ImagePage> => {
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
      ) as (Image & { total: number })[]
    } catch (err) {
      // FTS5 が使えない環境では検索だけ無効にする
      console.error('[DB] Prompt search failed:', err)
      return { images: [], total: 0 }
    }

    return toImagePage(rows)
  },
}

export const getPromptForImage = {
  get: async (imageId: number): Promise<ImagePromptRow | null> => {
    const sql = `
      SELECT image_id, prompt, negative, model, seed, indexed_at
      FROM image_prompts WHERE image_id = ?
    `
    return (prepare(db(), sql).get(imageId) as ImagePromptRow | undefined) ?? null
  },
}
