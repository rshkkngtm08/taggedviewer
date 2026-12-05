import type { TagGroup } from '../../../shared/types'
import { dbManager } from '../connection'
import { prepare } from '../statements'

const db = () => dbManager.db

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
