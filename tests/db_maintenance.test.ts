// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'fs/promises'
import { join, sep } from 'path'
import { tmpdir } from 'os'

import dbManager from '../src/main/db'
import {
  clearDatabase,
  createTagGroup,
  getAllTagGroups,
  getImagePathsByIds,
  getImagesInPathScope,
  getSettings,
  getSmartFolders,
  insertImagesBulk,
  saveSmartFolder,
} from '../src/main/db'
import { pathScopePattern } from '../src/main/db/sync'
import { initSchema } from '../src/main/db/schema'

describe('DB の保守性', () => {
  let library: string

  beforeEach(async () => {
    library = await mkdtemp(join(tmpdir(), 'taggedviewer-maint-'))
    dbManager.connect(library)
    initSchema(dbManager.db)
  })

  afterEach(async () => {
    dbManager.close()
    await rm(library, { recursive: true, force: true })
  })

  it('クリーンアップの対象を区切り文字までにする', () => {
    const root = join(tmpdir(), 'images')
    expect(pathScopePattern(root)).toBe(root + sep + '%')

    // 末尾に区切り文字があっても二重にしない
    expect(pathScopePattern(root + sep)).toBe(root + sep + '%')
  })

  it('使っていない hash 列を持たない', () => {
    const columns = dbManager.db.prepare('PRAGMA table_info(images)').all() as { name: string }[]

    expect(columns.map((column) => column.name)).not.toContain('hash')
  })

  it('兄弟ディレクトリ (_old) をクリーンアップの対象にしない', async () => {
    await insertImagesBulk.run(['/lib/images/a.png', '/lib/images_old/b.png', '/lib/images/c.png'])

    const scope = await getImagesInPathScope.get('/lib/images/%')

    expect(scope.map((image) => image.filepath)).toEqual(['/lib/images/a.png', '/lib/images/c.png'])
  })

  it('db:clear はタググループとスマートフォルダも消す', async () => {
    await createTagGroup.run({ name: 'group', tagIds: [] })
    await saveSmartFolder.run({ name: 'folder', filter: { all: [], any: [], none: [] } })

    await clearDatabase.run()

    expect(await getAllTagGroups.get()).toEqual([])
    expect(await getSmartFolders.get()).toEqual([])
  })

  it('外部キーを有効にし、画像を消すとリンクも消える', async () => {
    expect(dbManager.db.pragma('foreign_keys', { simple: true })).toBe(1)

    const [image] = await insertImagesBulk.run(['/lib/a.png'])
    dbManager.db.prepare('INSERT INTO tags (name) VALUES (?)').run('cat')
    const tag = dbManager.db.prepare('SELECT id FROM tags WHERE name = ?').get('cat') as {
      id: number
    }
    dbManager.db
      .prepare('INSERT INTO image_tags (image_id, tag_id) VALUES (?, ?)')
      .run(image.id, tag.id)

    dbManager.db.prepare('DELETE FROM images WHERE id = ?').run(image.id)

    const links = dbManager.db.prepare('SELECT COUNT(*) as count FROM image_tags').get() as {
      count: number
    }
    expect(links.count).toBe(0)
  })

  it('壊れた設定値は既定値にし、他のキーは読む', async () => {
    const put = dbManager.db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
    put.run('threadCount', '{broken')
    put.run('language', JSON.stringify('ja'))

    const settings = await getSettings.get()

    expect(settings.threadCount).toBe(2)
    expect(settings.language).toBe('ja')
  })

  it('SQLite の変数上限を超えないよう 500 件ずつ引く', async () => {
    const paths = Array.from({ length: 1200 }, (_, i) => `/lib/${i}.png`)
    const images = await insertImagesBulk.run(paths)
    const ids = images.map((image) => image.id)

    const found = await getImagePathsByIds.get(ids)

    expect(found).toHaveLength(1200)
    expect(found).toContain('/lib/1199.png')
  })
})
