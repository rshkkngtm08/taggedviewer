import { existsSync, statSync } from 'fs'
import type { Image } from '../../../shared/types'
import { dbManager } from '../connection'
import { prepare } from '../statements'

const db = () => dbManager.db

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
