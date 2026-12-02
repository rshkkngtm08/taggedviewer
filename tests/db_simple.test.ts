// @vitest-environment node
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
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

import dbManager, { getAllImages, insertImagesBulk, clearDatabase } from '../src/main/db'

describe('Database Tests', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-db-simple-${process.pid}`)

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

  it('should handle pagination with 0 items', async () => {
    const images = await getAllImages.all(100, 0)
    expect(images).toEqual([])
  })

  it('should fetch images with limit and offset', async () => {
    const testFiles = ['img1.png', 'img2.png', 'img3.png']
    await insertImagesBulk.run(testFiles)

    const page1 = await getAllImages.all(2, 0)
    expect(page1.length).toBe(2)
    // Ordered by scanned_at DESC (newest first).
    // insertImagesBulk inserts sequentially, so timestamp might be same or close.
    // The query is ORDER BY scanned_at DESC.

    const page2 = await getAllImages.all(2, 2)
    expect(page2.length).toBe(1)
  })

  it('should handle default parameters', async () => {
    await insertImagesBulk.run(['test.png'])
    const images = await getAllImages.all()
    expect(images.length).toBe(1)
  })
})
