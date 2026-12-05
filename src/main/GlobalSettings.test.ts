// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'

vi.mock('electron', () => ({ app: { getPath: () => tmpdir() } }))

import { GlobalSettings } from './GlobalSettings'

describe('GlobalSettings', () => {
  let dir: string
  let file: string

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'taggedviewer-settings-'))
    file = join(dir, 'global-settings.json')
  })

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true })
  })

  it('壊れた JSON でも既定値で起動する', async () => {
    await writeFile(file, '{broken')

    const settings = new GlobalSettings(file)

    expect(settings.recentLibraries).toEqual([])
    expect(settings.lastOpenLibrary).toBeNull()
  })

  it('足りないキーは既定値で埋める', async () => {
    await writeFile(file, JSON.stringify({ lastOpenLibrary: '/libs/a' }))

    const settings = new GlobalSettings(file)

    expect(settings.recentLibraries).toEqual([])
    expect(settings.lastOpenLibrary).toBe('/libs/a')
  })

  it('履歴を先頭に足し、重複させず 10 件までにする', () => {
    const settings = new GlobalSettings(file)

    for (let i = 0; i < 12; i++) settings.addRecentLibrary(`/libs/${i}`)
    settings.addRecentLibrary('/libs/5')

    expect(settings.recentLibraries).toHaveLength(10)
    expect(settings.recentLibraries[0]).toBe('/libs/5')
    expect(new Set(settings.recentLibraries).size).toBe(10)
  })

  it('保存は一時ファイルを経由し、残骸を残さない', async () => {
    const settings = new GlobalSettings(file)

    settings.addRecentLibrary('/libs/a')

    const saved = JSON.parse(await readFile(file, 'utf8'))
    expect(saved.recentLibraries).toEqual(['/libs/a'])
    expect(saved.lastOpenLibrary).toBe('/libs/a')
    expect((await readdir(dir)).filter((name) => name.endsWith('.tmp'))).toEqual([])
  })

  it('保存した内容を読み直せる', async () => {
    new GlobalSettings(file).addRecentLibrary('/libs/a')

    const reloaded = new GlobalSettings(file)

    expect(reloaded.recentLibraries).toEqual(['/libs/a'])
    expect(reloaded.lastOpenLibrary).toBe('/libs/a')
  })
})
