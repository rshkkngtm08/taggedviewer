// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { join } from 'path'
import { tmpdir } from 'os'
import { existsSync, rmSync } from 'fs'

vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'userData') return process.cwd()
      return ''
    },
  },
}))

import dbManager, { getImagesByTagFilter, getImagesByTags } from '../src/main/db'

describe('タグ条件 (AND / OR / NOT)', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-filter-${process.pid}`)
  let ids: { [key: string]: number } = {}

  const linkTag = (imageId: number, name: string) => {
    dbManager.db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').run(name)
    const tag = dbManager.db.prepare('SELECT id FROM tags WHERE name = ?').get(name) as {
      id: number
    }
    dbManager.db
      .prepare('INSERT OR IGNORE INTO image_tags (image_id, tag_id) VALUES (?, ?)')
      .run(imageId, tag.id)
  }

  const search = (filter: { all?: string[]; any?: string[]; none?: string[] }, limit = 100) =>
    getImagesByTagFilter.get({ filter, limit, offset: 0, sortBy: 'name', order: 'asc' })

  beforeAll(() => {
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
    dbManager.connect(testLibPath)
  })

  afterAll(() => {
    dbManager.close()
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
  })

  beforeEach(() => {
    dbManager.db.prepare('DELETE FROM image_tags').run()
    dbManager.db.prepare('DELETE FROM tags').run()
    dbManager.db.prepare('DELETE FROM images').run()

    const insert = dbManager.db.prepare(
      'INSERT INTO images (filepath, scanned_at, processed) VALUES (?, ?, 1)'
    )
    const now = new Date().toISOString()
    ids = {
      a: insert.run('E:/lib/a.png', now).lastInsertRowid as number,
      b: insert.run('E:/lib/b.png', now).lastInsertRowid as number,
      c: insert.run('E:/lib/c.png', now).lastInsertRowid as number,
      d: insert.run('E:/lib/d.png', now).lastInsertRowid as number,
    }

    // a: cat + smile / b: cat + dog / c: dog / d: タグなし
    linkTag(ids.a, 'cat')
    linkTag(ids.a, 'smile')
    linkTag(ids.b, 'cat')
    linkTag(ids.b, 'dog')
    linkTag(ids.c, 'dog')
  })

  it('all は指定タグをすべて持つ画像だけを返す', async () => {
    const one = await search({ all: ['cat'] })
    expect(one.total).toBe(2)
    expect(one.images.map((image) => image.id)).toEqual([ids.a, ids.b])

    const both = await search({ all: ['cat', 'smile'] })
    expect(both.total).toBe(1)
    expect(both.images.map((image) => image.id)).toEqual([ids.a])
  })

  it('any はどれか 1 つ持つ画像を返す', async () => {
    const result = await search({ any: ['smile', 'dog'] })
    expect(result.total).toBe(3)
    expect(result.images.map((image) => image.id)).toEqual([ids.a, ids.b, ids.c])
  })

  it('none は指定タグを持たない画像を返す', async () => {
    const result = await search({ none: ['cat'] })
    expect(result.total).toBe(2)
    expect(result.images.map((image) => image.id)).toEqual([ids.c, ids.d])
  })

  it('all と none を組み合わせられる', async () => {
    const result = await search({ all: ['cat'], none: ['dog'] })
    expect(result.total).toBe(1)
    expect(result.images.map((image) => image.id)).toEqual([ids.a])
  })

  it('all / any / none を同時に指定できる', async () => {
    const result = await search({ all: ['cat'], any: ['smile', 'dog'], none: ['dog'] })
    expect(result.total).toBe(1)
    expect(result.images.map((image) => image.id)).toEqual([ids.a])
  })

  it('どれも指定しなければ全件を返す', async () => {
    const result = await search({})
    expect(result.total).toBe(4)
  })

  it('同じタグを重複して指定しても結果は変わらない', async () => {
    const result = await search({ all: ['cat', 'cat'], any: ['dog', 'dog'] })
    expect(result.total).toBe(1)
    expect(result.images.map((image) => image.id)).toEqual([ids.b])
  })

  it('ページングしても total は絞り込み後の件数', async () => {
    const page = await getImagesByTagFilter.get({
      filter: { any: ['smile', 'dog'] },
      limit: 1,
      offset: 1,
      sortBy: 'name',
      order: 'asc',
    })
    expect(page.images).toHaveLength(1)
    expect(page.total).toBe(3)
  })

  it('getImagesByTags は従来どおり AND として動く', async () => {
    const result = await getImagesByTags.get({ tagNames: ['cat', 'dog'] })
    expect(result.total).toBe(1)
    expect(result.images.map((image) => image.id)).toEqual([ids.b])
  })
})
