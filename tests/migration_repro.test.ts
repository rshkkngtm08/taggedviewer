// @vitest-environment node
import { describe, it, expect, vi, beforeAll, afterAll } from 'vitest'
import { join } from 'path'
import { existsSync, mkdirSync, rmSync } from 'fs'
import Database from 'better-sqlite3'

// db.ts は import 時に app.getPath('userData') から旧 DB のパスを決めるため、
// 一時ディレクトリを返すモックを先に差し込む
vi.mock('electron', async () => {
  const { mkdtempSync } = await import('fs')
  const { tmpdir } = await import('os')
  const { join: joinPath } = await import('path')
  const userDataDir = mkdtempSync(joinPath(tmpdir(), 'taggedviewer-migration-'))
  return {
    app: {
      getPath: () => userDataDir,
    },
  }
})

import { app } from 'electron'
import dbManager from '../src/main/db'

describe('Database Migration', () => {
  let userDataDir: string
  let libraryPath: string
  let legacyDbPath: string

  const legacyFilepath = '/legacy/a.jpg'

  beforeAll(() => {
    userDataDir = app.getPath('userData')
    libraryPath = join(userDataDir, 'library')
    mkdirSync(libraryPath, { recursive: true })
    legacyDbPath = join(userDataDir, 'taggedviewer-db-v2.sqlite')

    // file_modified_at を持たない旧スキーマ + 移行先を知るための settings
    const legacyDb = new Database(legacyDbPath)
    legacyDb.exec(`
      CREATE TABLE images (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        filepath TEXT UNIQUE,
        hash TEXT,
        scanned_at TEXT,
        processed INTEGER DEFAULT 0
      );
      CREATE INDEX idx_images_scanned_at ON images(scanned_at DESC);
      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT
      );
    `)
    legacyDb
      .prepare('INSERT INTO images (filepath, scanned_at, processed) VALUES (?, ?, 1)')
      .run(legacyFilepath, '2023-01-01T00:00:00.000Z')
    legacyDb
      .prepare('INSERT INTO settings (key, value) VALUES (?, ?)')
      .run('libraryPath', JSON.stringify(libraryPath))
    legacyDb.close()
  })

  afterAll(() => {
    dbManager.close()
    if (existsSync(userDataDir)) rmSync(userDataDir, { recursive: true, force: true })
  })

  it('should migrate from old schema and add missing columns', () => {
    const migrated = dbManager.tryMigrateLegacy()
    expect(migrated).toBe(libraryPath)

    // 旧 DB はライブラリへコピーされ、元ファイルは .migrated にリネームされる
    const targetDbPath = join(libraryPath, '.taggedviewer', 'taggedviewer.sqlite')
    expect(existsSync(targetDbPath)).toBe(true)
    expect(existsSync(legacyDbPath + '.migrated')).toBe(true)

    // 旧スキーマのまま開いても、不足列が補われて既存行が残る
    dbManager.connect(migrated!)
    const columns = dbManager.db.prepare('PRAGMA table_info(images)').all() as { name: string }[]
    expect(columns.some((c) => c.name === 'file_modified_at')).toBe(true)

    const rows = dbManager.db.prepare('SELECT filepath FROM images').all() as { filepath: string }[]
    expect(rows.map((r) => r.filepath)).toEqual([legacyFilepath])
  })
})
