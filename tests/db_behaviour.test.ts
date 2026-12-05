// @vitest-environment node
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
import { join } from 'path'
import { tmpdir } from 'os'
import { existsSync, rmSync } from 'fs'

vi.mock('electron', () => ({
  app: {
    getPath: () => join(tmpdir(), 'taggedviewer-test-userdata'),
  },
}))

import dbManager, {
  clearDatabase,
  deleteImagesBulkByPaths,
  getAllImages,
  getAllTags,
  getImagesByTags,
  getImagesInPathScope,
  insertImagesBulk,
  processImageResultsBulk,
} from '../src/main/db'

describe('DB behaviour', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-behaviour-${process.pid}`)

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

  it('does not duplicate filepaths and refreshes the mtime of a changed file', async () => {
    const mtime = '2020-01-01T00:00:00.000Z'
    const first = await insertImagesBulk.run(['a.png'], { 'a.png': mtime })
    expect(first[0].inserted).toBe(true)

    const second = await insertImagesBulk.run(['a.png'], {
      'a.png': '2021-01-01T00:00:00.000Z',
    })
    expect(second[0].inserted).toBe(false)
    expect(second[0].id).toBe(first[0].id)

    const rows = await getAllImages.all()
    expect(rows).toHaveLength(1)
    expect(rows[0].file_modified_at).toBe('2021-01-01T00:00:00.000Z')
  })

  it('deduplicates tag names and refreshes the tag cache', async () => {
    expect(await getAllTags.all()).toEqual([])

    const images = await insertImagesBulk.run(['b.png'])
    await processImageResultsBulk.run([{ imageId: images[0].id, tagNames: ['cat', 'cat', 'dog'] }])

    const tags = await getAllTags.all()
    expect(tags.map((t) => t.name).sort()).toEqual(['cat', 'dog'])
    expect(tags.find((t) => t.name === 'cat')?.count).toBe(1)
  })

  it('filters images by AND of the selected tags', async () => {
    const images = await insertImagesBulk.run(['both.png', 'only-cat.png'])
    await processImageResultsBulk.run([
      { imageId: images[0].id, tagNames: ['cat', 'dog'] },
      { imageId: images[1].id, tagNames: ['cat'] },
    ])

    const both = await getImagesByTags.get({ tagNames: ['cat', 'dog'] })
    expect(both.images.map((i) => i.filepath)).toEqual(['both.png'])
    expect(both.total).toBe(1)
  })

  it('returns the total count with every page of tag results', async () => {
    const images = await insertImagesBulk.run(['1.png', '2.png', '3.png', '4.png'])
    await processImageResultsBulk.run(
      images.map((img) => ({ imageId: img.id, tagNames: ['many'] }))
    )

    const first = await getImagesByTags.get({ tagNames: ['many'], limit: 2, offset: 0 })
    const second = await getImagesByTags.get({ tagNames: ['many'], limit: 2, offset: 2 })

    expect(first.images).toHaveLength(2)
    expect(first.total).toBe(4)
    expect(second.images).toHaveLength(2)
    expect(second.total).toBe(4)
  })

  it('returns no rows and a zero total when no image matches', async () => {
    const result = await getImagesByTags.get({ tagNames: ['missing-tag'] })
    expect(result).toEqual({ images: [], total: 0 })
  })

  it('deletes images in bulk and drops their tag associations', async () => {
    const images = await insertImagesBulk.run(['x.png', 'y.png', 'z.png'])
    await processImageResultsBulk.run([{ imageId: images[0].id, tagNames: ['keep-me'] }])

    const removed = await deleteImagesBulkByPaths.run(['x.png', 'y.png', 'missing.png'])
    expect(removed).toBe(2)

    const remaining = await getAllImages.all()
    expect(remaining.map((i) => i.filepath)).toEqual(['z.png'])
    // 画像が消えたのでタグ件数も 0 になる
    const tags = await getAllTags.all()
    expect(tags.find((t) => t.name === 'keep-me')?.count).toBe(0)
  })

  it('scopes cleanup queries by library path', async () => {
    await insertImagesBulk.run([
      join(testLibPath, 'inside.png'),
      join(tmpdir(), 'outside-library', 'outside.png'),
    ])

    const inScope = await getImagesInPathScope.get(`${testLibPath}%`)
    expect(inScope.map((i) => i.filepath)).toEqual([join(testLibPath, 'inside.png')])
  })
})
