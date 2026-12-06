import type { TagBackup, TagBackupImage, TagBackupTag } from '../../tag-backup'
import { dbManager } from '../connection'
import { prepare } from '../statements'
import { invalidateTagsCache } from './tags'

const db = () => dbManager.db

/** 書き出す内容。タグが 1 つも無い画像は含めない */
export type TagBackupContent = Pick<TagBackup, 'tags' | 'images'>

export interface TagImportResult {
  /** 読み込んだタグの数 */
  tags: number
  /** 新しく付いた画像とタグの関連 */
  linksAdded: number
  /** バックアップの画像のうち、ライブラリにあった枚数 */
  imagesMatched: number
  /** ライブラリに無かった (再スキャン待ちの) 枚数 */
  imagesMissing: number
}

export const exportTagBackup = {
  all: async (): Promise<TagBackupContent> => {
    const database = db()
    const tags = prepare(
      database,
      'SELECT name, is_favorite, is_hidden FROM tags ORDER BY name ASC'
    ).all() as { name: string; is_favorite: number; is_hidden: number }[]

    const links = prepare(
      database,
      `SELECT i.filepath AS filepath, t.name AS name
       FROM image_tags it
       JOIN images i ON i.id = it.image_id
       JOIN tags t ON t.id = it.tag_id
       ORDER BY i.filepath ASC, t.name ASC`
    ).all() as { filepath: string; name: string }[]

    // 画像ごとにまとめる (1 クエリで取って JS 側で畳む)
    const byImage = new Map<string, string[]>()
    for (const link of links) {
      const names = byImage.get(link.filepath)
      if (names) names.push(link.name)
      else byImage.set(link.filepath, [link.name])
    }

    return {
      tags: tags.map(
        (tag): TagBackupTag => ({
          name: tag.name,
          favorite: tag.is_favorite === 1,
          hidden: tag.is_hidden === 1,
        })
      ),
      images: [...byImage].map(([filepath, names]): TagBackupImage => ({ filepath, tags: names })),
    }
  },
}

/**
 * バックアップを現在のライブラリへ戻す。
 *
 * タグは名前で作り直し、お気に入り / 非表示はバックアップの値に合わせる。画像はパスで
 * 引き当て、見つかったものにだけタグを付け直す。同じファイルを 2 回読んでも関連は増えない。
 */
export const importTagBackup = {
  run: async (data: TagBackupContent): Promise<TagImportResult> => {
    const database = db()
    const insertTagStmt = prepare(database, 'INSERT OR IGNORE INTO tags (name) VALUES (?)')
    const setFlagsStmt = prepare(
      database,
      'UPDATE tags SET is_favorite = ?, is_hidden = ? WHERE name = ?'
    )
    const getTagIdStmt = prepare(database, 'SELECT id FROM tags WHERE name = ?')
    const getImageIdStmt = prepare(database, 'SELECT id FROM images WHERE filepath = ?')
    const linkStmt = prepare(
      database,
      'INSERT OR IGNORE INTO image_tags (image_id, tag_id, score) VALUES (?, ?, 1.0)'
    )

    const uniqueTags = new Map<string, TagBackupTag>()
    for (const tag of data.tags) {
      const name = tag.name.trim()
      if (name && !uniqueTags.has(name)) uniqueTags.set(name, tag)
    }

    let linksAdded = 0
    let imagesMatched = 0
    let imagesMissing = 0

    database.transaction(() => {
      const tagIds = new Map<string, number>()
      for (const [name, tag] of uniqueTags) {
        insertTagStmt.run(name)
        setFlagsStmt.run(tag.favorite ? 1 : 0, tag.hidden ? 1 : 0, name)
        const row = getTagIdStmt.get(name) as { id: number } | undefined
        if (row) tagIds.set(name, row.id)
      }

      for (const image of data.images) {
        const imageId = (getImageIdStmt.get(image.filepath) as { id: number } | undefined)?.id
        if (imageId === undefined) {
          imagesMissing++
          continue
        }
        imagesMatched++
        for (const name of new Set(image.tags.map((tag) => tag.trim()))) {
          const tagId = tagIds.get(name)
          if (tagId === undefined) continue
          linksAdded += linkStmt.run(imageId, tagId).changes
        }
      }
    })()

    invalidateTagsCache()
    return { tags: uniqueTags.size, linksAdded, imagesMatched, imagesMissing }
  },
}
