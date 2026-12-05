import type { SmartFolder, TagFilter } from '../../../shared/types'
import { dbManager } from '../connection'
import { prepare } from '../statements'
import { normalizeTagFilter } from './tag-filter'

const db = () => dbManager.db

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
