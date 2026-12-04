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
  addTagsToImages,
  removeTagsFromImages,
  resetProcessedImages,
  getAllTags,
} from '../src/main/db'

describe('複数画像への一括タグ操作', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-batch-${process.pid}`)
  let ids: number[] = []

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
    ids = [
      insert.run('E:/lib/a.png', now).lastInsertRowid,
      insert.run('E:/lib/b.png', now).lastInsertRowid,
      insert.run('E:/lib/c.png', now).lastInsertRowid,
    ] as number[]
  })

  const countLinks = () =>
    (dbManager.db.prepare('SELECT COUNT(*) as count FROM image_tags').get() as { count: number })
      .count

  it('選択した画像すべてにタグを付ける', async () => {
    const added = await addTagsToImages.run({
      imageIds: [ids[0], ids[1]],
      tagNames: ['blue hair', 'smile'],
    })

    expect(added).toBe(4)
    expect(countLinks()).toBe(4)

    const tags = await getAllTags.all()
    expect(tags.find((tag) => tag.name === 'blue hair')?.count).toBe(2)
  })

  it('同じタグを二度付けても増えない', async () => {
    await addTagsToImages.run({ imageIds: [ids[0]], tagNames: ['smile'] })
    const added = await addTagsToImages.run({ imageIds: [ids[0]], tagNames: ['smile'] })

    expect(added).toBe(0)
    expect(countLinks()).toBe(1)
  })

  it('タグ名の前後の空白は落とし、空の名前は無視する', async () => {
    const added = await addTagsToImages.run({
      imageIds: [ids[0]],
      tagNames: ['  smile  ', '   '],
    })

    expect(added).toBe(1)
    const tags = await getAllTags.all()
    expect(tags.map((tag) => tag.name)).toEqual(['smile'])
  })

  it('選択した画像からだけタグを外す', async () => {
    await addTagsToImages.run({ imageIds: [ids[0], ids[1]], tagNames: ['smile'] })

    const removed = await removeTagsFromImages.run({
      imageIds: [ids[0]],
      tagNames: ['smile'],
    })

    expect(removed).toBe(1)
    const rows = dbManager.db
      .prepare('SELECT image_id FROM image_tags ORDER BY image_id')
      .all() as { image_id: number }[]
    expect(rows.map((row) => row.image_id)).toEqual([ids[1]])
  })

  it('存在しないタグを外しても失敗しない', async () => {
    const removed = await removeTagsFromImages.run({
      imageIds: [ids[0]],
      tagNames: ['nonexistent'],
    })
    expect(removed).toBe(0)
  })

  it('選択した画像だけ未タグに戻す', async () => {
    const reset = await resetProcessedImages.run([ids[0], ids[2]])
    expect(reset).toBe(2)

    const rows = dbManager.db.prepare('SELECT id, processed FROM images ORDER BY id').all() as {
      id: number
      processed: number
    }[]
    expect(rows.find((row) => row.id === ids[0])?.processed).toBe(0)
    expect(rows.find((row) => row.id === ids[1])?.processed).toBe(1)
    expect(rows.find((row) => row.id === ids[2])?.processed).toBe(0)
  })

  it('空の選択では何もしない', async () => {
    await expect(addTagsToImages.run({ imageIds: [], tagNames: ['smile'] })).resolves.toBe(0)
    await expect(removeTagsFromImages.run({ imageIds: [ids[0]], tagNames: [] })).resolves.toBe(0)
    await expect(resetProcessedImages.run([])).resolves.toBe(0)
    expect(countLinks()).toBe(0)
  })
})
