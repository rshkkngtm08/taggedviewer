// @vitest-environment node
import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest'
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

import dbManager, { getSettings, updateSettings } from '../src/main/db'

describe('設定: サムネイル生成の方針', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-thumb-quality-${process.pid}`)

  beforeAll(() => {
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
    dbManager.connect(testLibPath)
  })

  afterAll(() => {
    dbManager.close()
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
  })

  beforeEach(() => {
    dbManager.db.prepare('DELETE FROM settings').run()
  })

  it('既定は高速生成 (fast)', async () => {
    await expect(getSettings.get()).resolves.toMatchObject({ thumbnailQuality: 'fast' })
  })

  it('高画質 (high) に切り替えると保存され、次の取得でも残る', async () => {
    const updated = await updateSettings.run({ thumbnailQuality: 'high' })
    expect(updated.thumbnailQuality).toBe('high')

    await expect(getSettings.get()).resolves.toMatchObject({ thumbnailQuality: 'high' })
  })

  it('未知の値は高速生成 (fast) に戻す', async () => {
    dbManager.db
      .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
      .run('thumbnailQuality', JSON.stringify('ultra'))

    await expect(getSettings.get()).resolves.toMatchObject({ thumbnailQuality: 'fast' })
  })
})
