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

import dbManager, { getImagePathsByIds, insertImagesBulk } from '../src/main/db'

describe('画像 ID からパスを引く', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-byids-${process.pid}`)

  beforeAll(() => {
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
    dbManager.connect(testLibPath)
  })

  afterAll(() => {
    dbManager.close()
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
  })

  beforeEach(() => {
    dbManager.db.prepare('DELETE FROM images').run()
  })

  it('存在する ID のパスだけを返し、重複した ID は 1 回だけ扱う', async () => {
    const inserted = await insertImagesBulk.run(['E:/lib/a.png', 'E:/lib/b.png'])

    const paths = await getImagePathsByIds.get([inserted[1].id, inserted[0].id, inserted[1].id])

    expect(paths.sort()).toEqual(['E:/lib/a.png', 'E:/lib/b.png'])
  })

  it('ID が空なら何も返さない', async () => {
    await expect(getImagePathsByIds.get([])).resolves.toEqual([])
  })
})
