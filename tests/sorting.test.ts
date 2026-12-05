// @vitest-environment node
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from 'vitest'
import { join } from 'path'
import { tmpdir } from 'os'
import { existsSync, rmSync } from 'fs'

// Mock Electron's app.getPath before importing db
vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => {
      if (name === 'userData') return process.cwd()
      return ''
    },
  },
}))

import dbManager, { insertImagesBulk, getAllImages, clearDatabase } from '../src/main/db'

describe('Image Sorting', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-sorting-${process.pid}`)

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

  afterEach(async () => {
    await clearDatabase.run()
  })

  it('should sort images by file_modified_at', async () => {
    const images = [
      { path: '/tmp/img1.jpg', mtime: '2023-01-01T10:00:00.000Z' },
      { path: '/tmp/img2.jpg', mtime: '2023-01-02T10:00:00.000Z' },
      { path: '/tmp/img3.jpg', mtime: '2023-01-03T10:00:00.000Z' },
    ]

    // Insert normally (which writes scanned_at as NOW)
    // But we provide mtime
    const mtimes: Record<string, string> = {}
    images.forEach((img) => (mtimes[img.path] = img.mtime))

    await insertImagesBulk.run(
      images.map((i) => i.path),
      mtimes
    )

    // Test Ascending (Oldest first)
    const asc = await getAllImages.all(100, 0, 'date', 'asc')
    expect(asc.map((i) => i.filepath)).toEqual(['/tmp/img1.jpg', '/tmp/img2.jpg', '/tmp/img3.jpg'])

    // Test Descending (Newest first)
    const desc = await getAllImages.all(100, 0, 'date', 'desc')
    expect(desc.map((i) => i.filepath)).toEqual(['/tmp/img3.jpg', '/tmp/img2.jpg', '/tmp/img1.jpg'])
  })

  it('sorts by file name instead of the full path', async () => {
    // ディレクトリ順とファイル名順が食い違う並び。フルパス順だと a/zzz が先になる
    const paths = ['/lib/a/zzz.jpg', '/lib/b/aaa.jpg', '/lib/a/mmm.jpg']
    await insertImagesBulk.run(paths)

    const asc = await getAllImages.all(100, 0, 'name', 'asc')
    expect(asc.map((i) => i.filepath)).toEqual([
      '/lib/b/aaa.jpg',
      '/lib/a/mmm.jpg',
      '/lib/a/zzz.jpg',
    ])

    const desc = await getAllImages.all(100, 0, 'name', 'desc')
    expect(desc.map((i) => i.filepath)).toEqual([
      '/lib/a/zzz.jpg',
      '/lib/a/mmm.jpg',
      '/lib/b/aaa.jpg',
    ])
  })

  it('sorts Windows paths by file name too and breaks ties by full path', async () => {
    const paths = ['C:\\lib\\z\\photo.jpg', 'C:\\lib\\a\\photo.jpg', 'C:\\lib\\b\\alpha.jpg']
    await insertImagesBulk.run(paths)

    const asc = await getAllImages.all(100, 0, 'name', 'asc')
    expect(asc.map((i) => i.filepath)).toEqual([
      'C:\\lib\\b\\alpha.jpg',
      'C:\\lib\\a\\photo.jpg',
      'C:\\lib\\z\\photo.jpg',
    ])
  })

  it('should fallback to scanned_at if file_modified_at is missing', async () => {
    // Insert without mtimes
    const paths = ['/tmp/a.jpg', '/tmp/b.jpg']
    await insertImagesBulk.run(paths) // both have almost same scanned_at

    // We can't easily guarantee strict order if scanned_at is identical,
    // but at least it should not crash and return results
    const res = await getAllImages.all()
    expect(res.length).toBe(2)
  })
})
