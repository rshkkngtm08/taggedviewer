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
  insertImagesBulk,
  processImageResultsBulk,
} from '../src/main/db'

describe('既存ファイルの更新日時', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-mtime-${process.pid}`)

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

  it('更新日時が変わったら書き換えて、タグを付け直す対象に戻す', async () => {
    const [first] = await insertImagesBulk.run(['a.png'], {
      'a.png': '2020-01-01T00:00:00.000Z',
    })
    await processImageResultsBulk.run([{ imageId: first.id, tagNames: ['cat'] }])

    const [second] = await insertImagesBulk.run(['a.png'], {
      'a.png': '2021-01-01T00:00:00.000Z',
    })

    expect(second.inserted).toBe(false)
    expect(second.updated).toBe(true)

    const [row] = await getAllImages.all()
    expect(row.file_modified_at).toBe('2021-01-01T00:00:00.000Z')
    expect(row.processed).toBe(0)
  })

  it('更新日時が同じなら処理済みのまま残す', async () => {
    const mtime = '2020-01-01T00:00:00.000Z'
    const [first] = await insertImagesBulk.run(['same.png'], { 'same.png': mtime })
    await processImageResultsBulk.run([{ imageId: first.id, tagNames: ['cat'] }])

    const [second] = await insertImagesBulk.run(['same.png'], { 'same.png': mtime })

    expect(second.updated).toBe(false)
    const [row] = await getAllImages.all()
    expect(row.file_modified_at).toBe(mtime)
    expect(row.processed).toBe(1)
  })

  it('更新日時が渡されなければ既存行を触らない', async () => {
    const [first] = await insertImagesBulk.run(['b.png'], {
      'b.png': '2020-01-01T00:00:00.000Z',
    })
    await processImageResultsBulk.run([{ imageId: first.id, tagNames: ['cat'] }])

    const [second] = await insertImagesBulk.run(['b.png'])

    expect(second.updated).toBe(false)
    const [row] = await getAllImages.all()
    expect(row.file_modified_at).toBe('2020-01-01T00:00:00.000Z')
    expect(row.processed).toBe(1)
  })
})
