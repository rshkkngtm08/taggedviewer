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

import dbManager, { getSmartFolders, saveSmartFolder, deleteSmartFolder } from '../src/main/db'

describe('スマートフォルダ (検索条件の保存)', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-smart-${process.pid}`)

  beforeAll(() => {
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
    dbManager.connect(testLibPath)
  })

  afterAll(() => {
    dbManager.close()
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
  })

  beforeEach(() => {
    dbManager.db.prepare('DELETE FROM smart_folders').run()
  })

  it('保存した条件を名前順で返す', async () => {
    await saveSmartFolder.run({
      name: 'blue',
      filter: { all: ['girl'], any: ['blue_hair', 'blue_eyes'], none: ['lowres'] },
    })
    await saveSmartFolder.run({ name: 'alone', filter: { all: ['solo'], any: [], none: [] } })

    const folders = await getSmartFolders.get()
    expect(folders.map((folder) => folder.name)).toEqual(['alone', 'blue'])
    expect(folders[1].filter).toEqual({
      all: ['girl'],
      any: ['blue_hair', 'blue_eyes'],
      none: ['lowres'],
    })
  })

  it('同じ名前で保存すると条件だけ上書きする', async () => {
    await saveSmartFolder.run({ name: 'red', filter: { all: ['red'], any: [], none: [] } })
    await saveSmartFolder.run({ name: 'red', filter: { all: ['red'], any: [], none: ['cat'] } })

    const folders = await getSmartFolders.get()
    expect(folders).toHaveLength(1)
    expect(folders[0].filter).toEqual({ all: ['red'], any: [], none: ['cat'] })
  })

  it('削除すると一覧から消える', async () => {
    const saved = await saveSmartFolder.run({
      name: 'temp',
      filter: { all: ['x'], any: [], none: [] },
    })
    const target = saved.find((folder) => folder.name === 'temp')!

    const rest = await deleteSmartFolder.run(target.id)
    expect(rest).toEqual([])
  })

  it('空の名前は保存できない', async () => {
    await expect(
      saveSmartFolder.run({ name: '  ', filter: { all: [], any: [], none: [] } })
    ).rejects.toThrow()
  })
})
