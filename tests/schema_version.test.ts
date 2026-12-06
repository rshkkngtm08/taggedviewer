// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'
import Database from 'better-sqlite3'

import { initPragma, initSchema, SCHEMA_VERSION } from '../src/main/db/schema'

describe('スキーマのバージョン管理', () => {
  let dir: string
  let db: Database.Database

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'taggedviewer-schema-'))
    db = new Database(join(dir, 'db.sqlite'))
    initPragma(db)
  })

  afterEach(async () => {
    db.close()
    await rm(dir, { recursive: true, force: true })
  })

  const version = () => db.pragma('user_version', { simple: true }) as number

  it('新しい DB は最新バージョンになり、再実行しても変わらない', () => {
    initSchema(db)
    expect(version()).toBe(SCHEMA_VERSION)

    initSchema(db)
    expect(version()).toBe(SCHEMA_VERSION)
  })

  it('バージョン 0 の旧 DB を最新へ移行し、データと不足列を残す', () => {
    db.exec(`
      CREATE TABLE images (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        filepath TEXT UNIQUE,
        scanned_at TEXT,
        processed INTEGER DEFAULT 0
      );
    `)
    db.prepare('INSERT INTO images (filepath, scanned_at, processed) VALUES (?, ?, 1)').run(
      '/lib/a.png',
      '2023-01-01T00:00:00.000Z'
    )
    expect(version()).toBe(0)

    initSchema(db)

    expect(version()).toBe(SCHEMA_VERSION)
    const columns = (db.prepare('PRAGMA table_xinfo(images)').all() as { name: string }[]).map(
      (column) => column.name
    )
    expect(columns).toContain('file_modified_at')
    expect(columns).toContain('extension')
    expect(db.prepare('SELECT filepath, extension FROM images').all()).toEqual([
      { filepath: '/lib/a.png', extension: 'png' },
    ])
  })

  it('アプリより新しいバージョンの DB には手を加えない', () => {
    const newer = SCHEMA_VERSION + 1
    db.pragma(`user_version = ${newer}`)

    initSchema(db)

    expect(version()).toBe(newer)
    const images = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'images'")
      .get()
    expect(images).toBeUndefined()
  })
})
