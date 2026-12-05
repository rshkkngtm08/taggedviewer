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

import dbManager, {
  getAllTags,
  getAllTagGroups,
  mergeTags,
  renameTag,
  createTagGroup,
} from '../src/main/db'

describe('タグの統合・改名', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-tagmanage-${process.pid}`)
  let imageIds: number[] = []

  const tagId = (name: string) => {
    const row = dbManager.db.prepare('SELECT id FROM tags WHERE name = ?').get(name) as
      | { id: number }
      | undefined
    return row?.id
  }

  beforeAll(() => {
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
    dbManager.connect(testLibPath)
  })

  afterAll(() => {
    dbManager.close()
    if (existsSync(testLibPath)) rmSync(testLibPath, { recursive: true, force: true })
  })

  beforeEach(() => {
    dbManager.db.prepare('DELETE FROM tag_group_tags').run()
    dbManager.db.prepare('DELETE FROM tag_groups').run()
    dbManager.db.prepare('DELETE FROM image_tags').run()
    dbManager.db.prepare('DELETE FROM tags').run()
    dbManager.db.prepare('DELETE FROM images').run()

    const insert = dbManager.db.prepare(
      'INSERT INTO images (filepath, scanned_at, processed) VALUES (?, ?, 1)'
    )
    const now = new Date().toISOString()
    imageIds = [
      insert.run('E:/lib/a.png', now).lastInsertRowid as number,
      insert.run('E:/lib/b.png', now).lastInsertRowid as number,
      insert.run('E:/lib/c.png', now).lastInsertRowid as number,
    ]

    for (const [imageId, name] of [
      [imageIds[0], 'kitten'],
      [imageIds[1], 'kitten'],
      [imageIds[1], 'cat'],
      [imageIds[2], 'cat'],
    ] as [number, string][]) {
      dbManager.db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').run(name)
      dbManager.db
        .prepare('INSERT INTO image_tags (image_id, tag_id) VALUES (?, ?)')
        .run(imageId, tagId(name))
    }
  })

  it('統合するとリンクが移り、元のタグは消える', async () => {
    const source = tagId('kitten')!
    const target = tagId('cat')!

    const result = await mergeTags.run({ sourceId: source, targetId: target })
    expect(result).toEqual({ merged: true, moved: 1 })

    expect(dbManager.db.prepare('SELECT id FROM tags WHERE name = ?').get('kitten')).toBeUndefined()
    const links = dbManager.db
      .prepare('SELECT image_id FROM image_tags WHERE tag_id = ? ORDER BY image_id')
      .all(target) as { image_id: number }[]
    expect(links.map((row) => row.image_id)).toEqual([imageIds[0], imageIds[1], imageIds[2]])
  })

  it('統合でお気に入り・非表示の設定は残る', async () => {
    dbManager.db.prepare('UPDATE tags SET is_favorite = 1 WHERE name = ?').run('kitten')
    dbManager.db.prepare('UPDATE tags SET is_hidden = 1 WHERE name = ?').run('cat')

    await mergeTags.run({ sourceId: tagId('kitten')!, targetId: tagId('cat')! })

    const merged = dbManager.db
      .prepare('SELECT is_favorite, is_hidden FROM tags WHERE name = ?')
      .get('cat') as { is_favorite: number; is_hidden: number }
    expect(merged).toEqual({ is_favorite: 1, is_hidden: 1 })
  })

  it('統合するとタググループのメンバーも引き継ぐ', async () => {
    const groups = await createTagGroup.run({ name: 'animals', tagIds: [tagId('kitten')!] })

    await mergeTags.run({ sourceId: tagId('kitten')!, targetId: tagId('cat')! })

    const after = await getAllTagGroups.get()
    expect(after).toHaveLength(1)
    expect(after[0].tags.map((tag) => tag.name)).toEqual(['cat'])
    expect(groups).toHaveLength(1)
  })

  it('同じタグ同士の統合は何もしない', async () => {
    const id = tagId('cat')!
    await expect(mergeTags.run({ sourceId: id, targetId: id })).resolves.toEqual({
      merged: false,
      moved: 0,
    })
    expect(getAllTags.all).toBeDefined()
  })

  it('統合・改名のあとはタグ一覧のキャッシュが更新される', async () => {
    // キャッシュを作る
    await getAllTags.all()
    await renameTag.run({ tagId: tagId('kitten')!, name: 'kitten-renamed' })
    const tags = await getAllTags.all()
    expect(tags.map((tag) => tag.name)).toContain('kitten-renamed')
    expect(tags.map((tag) => tag.name)).not.toContain('kitten')
  })

  it('改名すると名前だけが変わる', async () => {
    const id = tagId('kitten')!
    const result = await renameTag.run({ tagId: id, name: '  kitty  ' })
    expect(result).toEqual({ success: true })

    const renamed = await getAllTags.all()
    expect(renamed.map((tag) => tag.name)).toContain('kitty')
    const links = dbManager.db
      .prepare('SELECT COUNT(*) as count FROM image_tags WHERE tag_id = ?')
      .get(id) as { count: number }
    expect(links.count).toBe(2)
  })

  it('既存の名前への改名は拒否する', async () => {
    await expect(renameTag.run({ tagId: tagId('kitten')!, name: 'cat' })).resolves.toEqual({
      success: false,
      reason: 'duplicate',
    })
    expect(tagId('kitten')).toBeDefined()
  })

  it('空の名前・存在しないタグの改名は拒否する', async () => {
    await expect(renameTag.run({ tagId: tagId('kitten')!, name: '   ' })).resolves.toEqual({
      success: false,
      reason: 'invalid',
    })
    await expect(renameTag.run({ tagId: 999999, name: 'x' })).resolves.toEqual({
      success: false,
      reason: 'missing',
    })
  })
})
