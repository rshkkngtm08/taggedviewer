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
  abortSync,
  addFilesInBatches,
  clearDatabase,
  getAllImages,
  getSyncToken,
} from '../src/main/db'
import type { ScannedFile } from '../src/main/scanner'

const files = (count: number): ScannedFile[] =>
  Array.from({ length: count }, (_, index) => ({
    path: `C:/library/scan-${index}.png`,
    mtime: new Date(0),
  }))

describe('スキャンの中断トークン', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-sync-${process.pid}`)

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

  it('中断したあとの新しい実行は最後まで登録できる', async () => {
    // ライブラリ切替で abortSync() が呼ばれたあと、scan:start はトークンを取り直す
    abortSync()
    const token = getSyncToken()

    await addFilesInBatches(files(3), { token })

    expect(await getAllImages.all()).toHaveLength(3)
  })

  it('実行前に中断されていたら 1 件も登録しない', async () => {
    const token = getSyncToken()
    abortSync()

    await addFilesInBatches(files(3), { token })

    expect(await getAllImages.all()).toHaveLength(0)
  })

  it('実行中に中断されたら残りのバッチを登録しない', async () => {
    const token = getSyncToken()
    // 500 件区切りなので、最初のバッチの進捗で中断すると 2 バッチ目が止まる
    await addFilesInBatches(files(501), {
      token,
      onProgress: (current) => {
        if (current === 500) abortSync()
      },
    })

    expect(await getAllImages.all(1000)).toHaveLength(500)
  })

  it('新規登録と mtime 更新のパスを返す', async () => {
    const token = getSyncToken()
    const first = await addFilesInBatches(files(2), { token })

    expect(first.added).toBe(2)
    expect(first.addedPaths).toEqual(['C:/library/scan-0.png', 'C:/library/scan-1.png'])
    expect(first.updatedPaths).toEqual([])

    // 差し替え (mtime 変更) は新規ではなく更新として返す
    const touched = files(2).map((file) => ({ ...file, mtime: new Date(60_000) }))
    const second = await addFilesInBatches(touched, { token })

    expect(second.added).toBe(0)
    expect(second.addedPaths).toEqual([])
    expect(second.updatedPaths).toEqual(['C:/library/scan-0.png', 'C:/library/scan-1.png'])
  })
})
