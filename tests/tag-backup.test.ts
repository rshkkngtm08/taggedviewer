// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { join } from 'path'
import { tmpdir } from 'os'
import { rmSync, existsSync } from 'fs'

// DB のパス解決に使う Electron の app をモックする
vi.mock('electron', () => ({
  app: {
    getPath: () => join(process.cwd(), 'out', 'test-user-data'),
  },
}))

import dbManager, {
  clearDatabase,
  exportTagBackup,
  getAllTags,
  importTagBackup,
  insertImagesBulk,
  insertTag,
  linkImageTagsBulk,
  toggleFavoriteTag,
  toggleHiddenTag,
} from '../src/main/db'
import { parseTagBackup, serializeTagBackup, type TagBackup } from '../src/main/tag-backup'

describe('タグのエクスポートとインポート', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-backup-${process.pid}`)

  beforeAll(() => {
    if (existsSync(testLibPath)) {
      rmSync(testLibPath, { recursive: true, force: true })
    }
    dbManager.connect(testLibPath)
  })

  afterAll(() => {
    dbManager.close()
    if (existsSync(testLibPath)) {
      try {
        rmSync(testLibPath, { recursive: true, force: true })
      } catch {
        // Windows ではすぐに消せないことがある
      }
    }
  })

  beforeEach(async () => {
    await clearDatabase.run()
  })

  it('タグの設定と画像ごとのタグを書き出す', async () => {
    const images = await insertImagesBulk.run(['C:/lib/a.png', 'C:/lib/b.png', 'C:/lib/c.png'])
    const cat = await insertTag.run({ name: 'cat' })
    const dog = await insertTag.run({ name: 'dog' })
    const catId = cat.lastInsertRowid as number
    const dogId = dog.lastInsertRowid as number

    await linkImageTagsBulk.run([
      { imageId: images[0].id, tagId: catId },
      { imageId: images[0].id, tagId: dogId },
      { imageId: images[1].id, tagId: catId },
    ])
    await toggleFavoriteTag.run({ id: catId })
    await toggleHiddenTag.run({ id: dogId })

    const data = await exportTagBackup.all()

    expect(data.tags).toEqual([
      { name: 'cat', favorite: true, hidden: false },
      { name: 'dog', favorite: false, hidden: true },
    ])
    // タグが 1 つも無い画像は含めない
    expect(data.images).toEqual([
      { filepath: 'C:/lib/a.png', tags: ['cat', 'dog'] },
      { filepath: 'C:/lib/b.png', tags: ['cat'] },
    ])
  })

  it('DB を作り直したあとにタグと関連を復元する', async () => {
    await insertImagesBulk.run(['C:/lib/a.png', 'C:/lib/b.png'])
    const backup: TagBackup = {
      version: 1,
      exportedAt: '2026-12-06T00:00:00.000Z',
      libraryPath: 'C:/lib',
      tags: [
        { name: 'cat', favorite: true, hidden: false },
        { name: 'dog', favorite: false, hidden: true },
      ],
      images: [
        { filepath: 'C:/lib/a.png', tags: ['cat', 'dog'] },
        { filepath: 'C:/lib/b.png', tags: ['cat'] },
        { filepath: 'C:/lib/gone.png', tags: ['cat'] },
      ],
    }

    const result = await importTagBackup.run(backup)

    expect(result).toEqual({ tags: 2, linksAdded: 3, imagesMatched: 2, imagesMissing: 1 })
    const tags = await getAllTags.all()
    expect(tags.map((t) => [t.name, !!t.is_favorite, !!t.is_hidden])).toEqual([
      ['cat', true, false],
      ['dog', false, true],
    ])
  })

  it('同じバックアップを 2 回読み込んでも関連を重複させない', async () => {
    await insertImagesBulk.run(['C:/lib/a.png'])
    const backup: TagBackup = {
      version: 1,
      exportedAt: '2026-12-06T00:00:00.000Z',
      libraryPath: 'C:/lib',
      tags: [{ name: 'cat', favorite: false, hidden: false }],
      images: [{ filepath: 'C:/lib/a.png', tags: ['cat'] }],
    }

    const first = await importTagBackup.run(backup)
    const second = await importTagBackup.run(backup)

    expect(first.linksAdded).toBe(1)
    expect(second.linksAdded).toBe(0)
    expect(second.tags).toBe(1)
  })

  it('バックアップのタグ一覧に無い名前は作らない', async () => {
    await insertImagesBulk.run(['C:/lib/a.png'])

    const backup: TagBackup = {
      version: 1,
      exportedAt: '2026-12-06T00:00:00.000Z',
      libraryPath: 'C:/lib',
      tags: [{ name: 'cat', favorite: false, hidden: false }],
      images: [{ filepath: 'C:/lib/a.png', tags: ['cat', 'ghost'] }],
    }
    const result = await importTagBackup.run(backup)

    expect(result.linksAdded).toBe(1)
    const tags = await getAllTags.all()
    expect(tags.map((t) => t.name)).toEqual(['cat'])
  })

  it('ファイルの形を検証し、正しいものだけ受け付ける', () => {
    expect(parseTagBackup(null)).toBeNull()
    expect(parseTagBackup({})).toBeNull()
    expect(
      parseTagBackup({ version: 2, exportedAt: '', libraryPath: '', tags: [], images: [] })
    ).toBeNull()
    expect(
      parseTagBackup({
        version: 1,
        exportedAt: 'x',
        libraryPath: 'y',
        tags: [{ name: '' }],
        images: [],
      })
    ).toBeNull()
    expect(
      parseTagBackup({
        version: 1,
        exportedAt: 'x',
        libraryPath: 'y',
        tags: [],
        images: [{ filepath: 'a.png', tags: [1] }],
      })
    ).toBeNull()

    const parsed = parseTagBackup(
      JSON.parse(
        serializeTagBackup({
          exportedAt: '2026-12-06T00:00:00.000Z',
          libraryPath: 'C:/lib',
          tags: [{ name: 'cat', favorite: true, hidden: false }],
          images: [{ filepath: 'C:/lib/a.png', tags: ['cat'] }],
        })
      )
    )

    expect(parsed).toEqual({
      version: 1,
      exportedAt: '2026-12-06T00:00:00.000Z',
      libraryPath: 'C:/lib',
      tags: [{ name: 'cat', favorite: true, hidden: false }],
      images: [{ filepath: 'C:/lib/a.png', tags: ['cat'] }],
    })
  })
})
