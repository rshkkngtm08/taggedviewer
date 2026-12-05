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

import dbManager, {
  saveImagePrompts,
  searchImagesByPrompt,
  getUnindexedImageFiles,
  countUnindexedImages,
  getPromptForImage,
  deleteImagesBulkByPaths,
} from '../src/main/db'
import type { PromptFields } from '../src/main/prompt-metadata'

const fields = (patch: Partial<PromptFields> = {}): PromptFields => ({
  prompt: '',
  negative: '',
  model: '',
  seed: '',
  raw: '',
  ...patch,
})

const linkTag = (imageId: number, name: string) => {
  dbManager.db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').run(name)
  const tag = dbManager.db.prepare('SELECT id FROM tags WHERE name = ?').get(name) as { id: number }
  dbManager.db
    .prepare('INSERT OR IGNORE INTO image_tags (image_id, tag_id) VALUES (?, ?)')
    .run(imageId, tag.id)
}

describe('プロンプト検索 (FTS5)', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-prompt-${process.pid}`)
  let ids: number[] = []

  beforeAll(() => {
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
    dbManager.connect(testLibPath)
  })

  afterAll(() => {
    dbManager.close()
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
  })

  beforeEach(async () => {
    dbManager.db.prepare('DELETE FROM image_prompts').run()
    dbManager.db.prepare('DELETE FROM image_tags').run()
    dbManager.db.prepare('DELETE FROM images').run()

    const insert = dbManager.db.prepare(
      'INSERT INTO images (filepath, scanned_at, processed) VALUES (?, ?, 1)'
    )
    const now = new Date().toISOString()
    ids = [
      insert.run('E:/lib/a.png', now).lastInsertRowid,
      insert.run('E:/lib/b.png', now).lastInsertRowid,
      insert.run('E:/lib/c.png', now).lastInsertRowid,
    ] as number[]

    await saveImagePrompts.run([
      { imageId: ids[0], fields: fields({ prompt: '1girl, blue hair, smile' }) },
      { imageId: ids[1], fields: fields({ prompt: 'blue hair', negative: 'lowres' }) },
      { imageId: ids[2], fields: fields({ prompt: 'red dress' }) },
    ])
  })

  it('語の AND で画像を探し、総件数を返す', async () => {
    const result = await searchImagesByPrompt.get({
      query: 'blue hair',
      limit: 10,
      offset: 0,
      sortBy: 'date',
      order: 'desc',
    })

    expect(result.total).toBe(2)
    expect(result.images.map((image) => image.id).sort()).toEqual([ids[0], ids[1]].sort())
  })

  it('語順が違っても当たる', async () => {
    const result = await searchImagesByPrompt.get({
      query: 'hair blue',
      limit: 10,
      offset: 0,
      sortBy: 'date',
      order: 'desc',
    })
    expect(result.total).toBe(2)
  })

  it('ネガティブプロンプト側の語でも当たる', async () => {
    const result = await searchImagesByPrompt.get({
      query: 'lowres',
      limit: 10,
      offset: 0,
      sortBy: 'date',
      order: 'desc',
    })
    expect(result.images.map((image) => image.id)).toEqual([ids[1]])
  })

  it('一致しなければ空', async () => {
    const result = await searchImagesByPrompt.get({
      query: 'nonexistentword',
      limit: 10,
      offset: 0,
      sortBy: 'date',
      order: 'desc',
    })
    expect(result).toEqual({ images: [], total: 0 })
  })

  it('ページングしても total は全体の件数', async () => {
    const page = await searchImagesByPrompt.get({
      query: 'blue hair',
      limit: 1,
      offset: 1,
      sortBy: 'date',
      order: 'desc',
    })
    expect(page.images).toHaveLength(1)
    expect(page.total).toBe(2)
  })

  it('タグ条件と併用すると両方を満たす画像だけを返す', async () => {
    linkTag(ids[0], 'cat')
    linkTag(ids[1], 'dog')

    const result = await searchImagesByPrompt.get({
      query: 'blue hair',
      filter: { all: ['cat'], any: [], none: [] },
      limit: 10,
      offset: 0,
      sortBy: 'date',
      order: 'desc',
    })

    expect(result.total).toBe(1)
    expect(result.images.map((image) => image.id)).toEqual([ids[0]])
  })

  it('複数タグは AND で絞り、ページングしても total は絞り込み後の件数', async () => {
    linkTag(ids[0], 'cat')
    linkTag(ids[0], 'smile')
    linkTag(ids[1], 'cat')

    const both = await searchImagesByPrompt.get({
      query: 'blue hair',
      filter: { all: ['cat', 'smile'], any: [], none: [] },
      limit: 10,
      offset: 0,
      sortBy: 'date',
      order: 'desc',
    })
    expect(both.images.map((image) => image.id)).toEqual([ids[0]])

    const page = await searchImagesByPrompt.get({
      query: 'blue hair',
      filter: { all: ['cat'], any: [], none: [] },
      limit: 1,
      offset: 1,
      sortBy: 'date',
      order: 'desc',
    })
    expect(page.images).toHaveLength(1)
    expect(page.total).toBe(2)
  })

  it('タグが一致しなければ空', async () => {
    linkTag(ids[0], 'cat')

    const result = await searchImagesByPrompt.get({
      query: 'blue hair',
      filter: { all: ['missing'], any: [], none: [] },
      limit: 10,
      offset: 0,
      sortBy: 'date',
      order: 'desc',
    })
    expect(result).toEqual({ images: [], total: 0 })
  })

  it('条件が空ならタグで絞らない', async () => {
    linkTag(ids[0], 'cat')

    const result = await searchImagesByPrompt.get({
      query: 'blue hair',
      filter: { all: [], any: [], none: [] },
      limit: 10,
      offset: 0,
      sortBy: 'date',
      order: 'desc',
    })
    expect(result.total).toBe(2)
  })

  it('索引を上書きすると古い語では当たらなくなる', async () => {
    await saveImagePrompts.run([{ imageId: ids[0], fields: fields({ prompt: 'green eyes' }) }])

    const old = await searchImagesByPrompt.get({
      query: 'blue hair',
      limit: 10,
      offset: 0,
      sortBy: 'date',
      order: 'desc',
    })
    expect(old.total).toBe(1)

    const fresh = await searchImagesByPrompt.get({
      query: 'green eyes',
      limit: 10,
      offset: 0,
      sortBy: 'date',
      order: 'desc',
    })
    expect(fresh.images.map((image) => image.id)).toEqual([ids[0]])
  })

  it('画像を消すと検索結果からも消える', async () => {
    const removed = await deleteImagesBulkByPaths.run(['E:/lib/b.png'])
    expect(removed).toBe(1)

    const result = await searchImagesByPrompt.get({
      query: 'blue hair',
      limit: 10,
      offset: 0,
      sortBy: 'date',
      order: 'desc',
    })
    expect(result.images.map((image) => image.id)).toEqual([ids[0]])
  })

  it('未索引の画像だけを返し、件数も数える', async () => {
    dbManager.db
      .prepare('INSERT INTO images (filepath, scanned_at, processed) VALUES (?, ?, 1)')
      .run('E:/lib/d.png', new Date().toISOString())

    await expect(countUnindexedImages.get()).resolves.toBe(1)
    const pending = await getUnindexedImageFiles.get(10)
    expect(pending.map((row) => row.filepath)).toEqual(['E:/lib/d.png'])
  })

  it('1 枚分のプロンプトを取得できる', async () => {
    const row = await getPromptForImage.get(ids[2])
    expect(row).toMatchObject({ prompt: 'red dress' })

    await expect(getPromptForImage.get(9999)).resolves.toBeNull()
  })
})
