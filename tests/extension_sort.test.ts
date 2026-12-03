// @vitest-environment node
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { join } from 'path'
import { tmpdir } from 'os'
import { existsSync, mkdirSync, mkdtempSync, rmSync } from 'fs'
import Database from 'better-sqlite3'

vi.mock('electron', () => ({
  app: {
    getPath: () => join(tmpdir(), 'taggedviewer-ext-test-userdata'),
  },
}))

import dbManager, { clearDatabase, getAllImages, insertImagesBulk } from '../src/main/db'
import { getOrderByClause } from '../src/main/db/queries'

const MIXED_PATHS = [
  '/lib/b.JPG',
  '/lib/a.jpg',
  '/lib/dir.v2/c.png',
  '/lib/noext',
  '/lib/trailing.',
]

describe('Extension Sorting', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-ext-${process.pid}`)

  beforeAll(() => {
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
    dbManager.connect(testLibPath)
  })

  afterAll(() => {
    dbManager.close()
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
  })

  beforeEach(async () => {
    await clearDatabase.run()
  })

  it('sorts by extension (lowercase) then filepath', async () => {
    await insertImagesBulk.run(MIXED_PATHS)

    const asc = await getAllImages.all(100, 0, 'ext', 'asc')
    expect(asc.map((i) => i.filepath)).toEqual([
      '/lib/noext',
      '/lib/trailing.',
      '/lib/a.jpg',
      '/lib/b.JPG',
      '/lib/dir.v2/c.png',
    ])

    const desc = await getAllImages.all(100, 0, 'ext', 'desc')
    expect(desc.map((i) => i.filepath)).toEqual([
      '/lib/dir.v2/c.png',
      '/lib/b.JPG',
      '/lib/a.jpg',
      '/lib/trailing.',
      '/lib/noext',
    ])
  })

  it('sorts extension pages with LIMIT/OFFSET consistently', async () => {
    await insertImagesBulk.run([...MIXED_PATHS, '/lib/z.jpg', '/lib/y.jpg'])

    const firstPage = await getAllImages.all(3, 0, 'ext', 'asc')
    const secondPage = await getAllImages.all(3, 3, 'ext', 'asc')

    expect(firstPage.map((i) => i.filepath)).toEqual(['/lib/noext', '/lib/trailing.', '/lib/a.jpg'])
    expect(secondPage.map((i) => i.filepath)).toEqual(['/lib/b.JPG', '/lib/y.jpg', '/lib/z.jpg'])
  })

  it('uses the extension index instead of a temporary sort', () => {
    const plan = dbManager.db
      .prepare(
        `EXPLAIN QUERY PLAN SELECT * FROM images i ${getOrderByClause('ext', 'desc')} LIMIT 100 OFFSET 0`
      )
      .all() as { detail: string }[]

    const details = plan.map((row) => row.detail).join(' | ')
    expect(details).toContain('idx_images_extension')
    expect(details).not.toContain('TEMP B-TREE')
  })
})

describe('Extension column migration', () => {
  let legacyRoot: string
  let legacyRows: { id: number; filepath: string; scanned_at: string }[]

  beforeAll(() => {
    legacyRoot = mkdtempSync(join(tmpdir(), 'taggedviewer-ext-legacy-'))
    const dbDir = join(legacyRoot, '.taggedviewer')
    mkdirSync(dbDir, { recursive: true })

    // 拡張子列を持たない旧スキーマのライブラリ
    const legacyDb = new Database(join(dbDir, 'taggedviewer.sqlite'))
    legacyDb.exec(`
      CREATE TABLE images (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        filepath TEXT UNIQUE,
        hash TEXT,
        scanned_at TEXT,
        file_modified_at TEXT,
        processed INTEGER DEFAULT 0
      );
      CREATE TABLE tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT UNIQUE,
        is_favorite INTEGER DEFAULT 0,
        is_hidden INTEGER DEFAULT 0
      );
      CREATE TABLE image_tags (
        image_id INTEGER,
        tag_id INTEGER,
        score REAL,
        PRIMARY KEY (image_id, tag_id)
      );
      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT
      );
    `)
    const insert = legacyDb.prepare(
      'INSERT INTO images (filepath, scanned_at, file_modified_at, processed) VALUES (?, ?, ?, 1)'
    )
    legacyRows = ['/old/b.png', '/old/a.jpg', '/old/c'].map((filepath, i) => ({
      id: 0,
      filepath,
      scanned_at: `2023-01-0${i + 1}T00:00:00.000Z`,
    }))
    for (const row of legacyRows) {
      insert.run(row.filepath, row.scanned_at, row.scanned_at)
    }
    legacyDb.close()
  })

  afterAll(() => {
    dbManager.close()
    if (existsSync(legacyRoot)) rmSync(legacyRoot, { recursive: true, force: true })
  })

  it('adds the extension column to an existing library and sorts it', async () => {
    dbManager.connect(legacyRoot)

    // 生成列は table_info に出ないため table_xinfo で確認する
    const columns = dbManager.db.prepare('PRAGMA table_xinfo(images)').all() as { name: string }[]
    expect(columns.some((c) => c.name === 'extension')).toBe(true)

    // 拡張子なしが先頭、あとは gif < jpg < png
    const rows = await getAllImages.all(100, 0, 'ext', 'asc')
    expect(rows.map((i) => i.filepath)).toEqual(['/old/c', '/old/a.jpg', '/old/b.png'])
    expect(await getAllImages.all(100, 0, 'ext', 'desc')).toHaveLength(3)
  })

  it('keeps the extension in sync for rows inserted after migration', async () => {
    dbManager.connect(legacyRoot)
    await insertImagesBulk.run(['/old/new.GIF'])

    const rows = await getAllImages.all(100, 0, 'ext', 'asc')
    expect(rows.map((i) => i.filepath)).toEqual([
      '/old/c',
      '/old/new.GIF',
      '/old/a.jpg',
      '/old/b.png',
    ])
  })
})
