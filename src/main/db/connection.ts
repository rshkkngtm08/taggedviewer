import { join } from 'path'
import { app } from 'electron'
import { existsSync, renameSync, mkdirSync, copyFileSync } from 'fs'
import { initPragma, initSchema } from './schema'
import type { SqliteDatabase } from './statements'
import { clearAllowedMediaPaths } from '../media-allow'

const Database = require('better-sqlite3')

const getUserDataPath = () => {
  try {
    return app.getPath('userData')
  } catch {
    // Fallback for tests or non-electron environments
    return join(process.cwd(), 'out', 'test-user-data')
  }
}

// 旧バージョンのグローバル DB
const legacyDbPath = join(getUserDataPath(), 'taggedviewer-db-v2.sqlite')

class DatabaseManager {
  private _db: SqliteDatabase | null = null
  private currentLibraryPath: string | null = null

  get db(): SqliteDatabase {
    if (!this._db) {
      throw new Error('Database not connected. Please open a library first.')
    }
    return this._db
  }

  isOpen(): boolean {
    return !!this._db
  }

  close() {
    if (this._db) {
      this._db.close()
      this._db = null
      this.currentLibraryPath = null
    }
  }

  getCurrentLibraryPath() {
    return this.currentLibraryPath
  }

  connect(libraryPath: string) {
    // 別ライブラリのパスを許可したままにしない
    clearAllowedMediaPaths()
    if (this._db) {
      this._db.close()
      this._db = null
    }

    if (!existsSync(libraryPath)) {
      mkdirSync(libraryPath, { recursive: true })
    }

    const dotDir = join(libraryPath, '.taggedviewer')
    if (!existsSync(dotDir)) {
      mkdirSync(dotDir, { recursive: true })
    }

    const dbPath = join(dotDir, 'taggedviewer.sqlite')
    console.log(`[DB] Connecting to ${dbPath}`)

    this._db = new Database(dbPath) as SqliteDatabase
    this.currentLibraryPath = libraryPath
    initPragma(this._db)
    initSchema(this._db)

    // settings.libraryPath を実パスに合わせる
    const row = this._db.prepare('SELECT value FROM settings WHERE key = ?').get('libraryPath') as
      | { value: string }
      | undefined
    const currentPath = row ? JSON.parse(row.value) : null
    if (currentPath !== libraryPath) {
      this._db
        .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
        .run('libraryPath', JSON.stringify(libraryPath))
    }
  }

  // 旧グローバル DB をライブラリへ移行する。移行したライブラリパスを返す
  tryMigrateLegacy(): string | null {
    if (!existsSync(legacyDbPath)) return null

    console.log('[DB] Found legacy database, checking for migration...')
    try {
      const legacyDb = new Database(legacyDbPath) as SqliteDatabase
      const row = legacyDb
        .prepare('SELECT value FROM settings WHERE key = ?')
        .get('libraryPath') as { value: string } | undefined
      const libraryPath = row ? JSON.parse(row.value) : null
      legacyDb.close()

      if (libraryPath && existsSync(libraryPath)) {
        console.log(`[DB] Migrating legacy DB to ${libraryPath}`)
        const dotDir = join(libraryPath, '.taggedviewer')
        if (!existsSync(dotDir)) {
          mkdirSync(dotDir, { recursive: true })
        }
        const targetDbPath = join(dotDir, 'taggedviewer.sqlite')
        if (!existsSync(targetDbPath)) {
          copyFileSync(legacyDbPath, targetDbPath)
          console.log('[DB] Migration successful.')
          renameSync(legacyDbPath, legacyDbPath + '.migrated')
          return libraryPath
        }
      }
    } catch (e) {
      console.error('[DB] Migration failed', e)
    }
    return null
  }
}

export const dbManager = new DatabaseManager()
