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
  getAllImages,
  getImagesByTagFilter,
  insertImagesBulk,
  processImageResultsBulk,
} from '../src/main/db'

const count = 30

describe('ランダム順のページング', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-random-${process.pid}`)

  beforeAll(async () => {
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
    dbManager.connect(testLibPath)
  })

  afterAll(() => {
    dbManager.close()
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
  })

  beforeEach(async () => {
    await clearDatabase.run()
    const paths = Array.from({ length: count }, (_, index) => `C:/library/p${index}.png`)
    const inserted = await insertImagesBulk.run(paths)
    await processImageResultsBulk.run(
      inserted.slice(0, 10).map((row) => ({ imageId: row.id, tagNames: ['cat'] }))
    )
  })

  it('同じシードならページをまたいでも重複・欠落しない', async () => {
    const seed = 123456
    const pages = [
      await getAllImages.all(7, 0, 'random', 'desc', seed),
      await getAllImages.all(7, 7, 'random', 'desc', seed),
      await getAllImages.all(7, 14, 'random', 'desc', seed),
      await getAllImages.all(7, 21, 'random', 'desc', seed),
      await getAllImages.all(7, 28, 'random', 'desc', seed),
    ]
    const ids = pages.flat().map((image) => image.id)

    expect(ids).toHaveLength(count)
    expect(new Set(ids).size).toBe(count)
  })

  it('シードが変われば並びも変わる', async () => {
    const a = await getAllImages.all(count, 0, 'random', 'desc', 1)
    const b = await getAllImages.all(count, 0, 'random', 'desc', 2)

    expect(a.map((image) => image.id)).not.toEqual(b.map((image) => image.id))
  })

  it('タグ絞り込みでも同じシードでページが繋がる', async () => {
    const seed = 777
    const first = await getImagesByTagFilter.get({
      filter: { all: ['cat'] },
      limit: 4,
      offset: 0,
      sortBy: 'random',
      seed,
    })
    const second = await getImagesByTagFilter.get({
      filter: { all: ['cat'] },
      limit: 4,
      offset: 4,
      sortBy: 'random',
      seed,
    })

    const ids = [...first.images, ...second.images].map((image) => image.id)
    expect(first.total).toBe(10)
    expect(ids).toHaveLength(8)
    expect(new Set(ids).size).toBe(8)
  })
})
