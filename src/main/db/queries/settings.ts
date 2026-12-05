import type { Settings } from '../../../shared/types'
import { dbManager } from '../connection'
import { prepare } from '../statements'

const db = () => dbManager.db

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
