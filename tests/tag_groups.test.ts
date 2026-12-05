// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, rm } from 'fs/promises'
import { join } from 'path'
import { tmpdir } from 'os'

import dbManager from '../src/main/db'
import { createTagGroup, getAllTagGroups, insertImagesBulk } from '../src/main/db'
import { initSchema } from '../src/main/db/schema'

describe('getAllTagGroups', () => {
  let library: string

  beforeEach(async () => {
    library = await mkdtemp(join(tmpdir(), 'taggedviewer-groups-'))
    dbManager.connect(library)
    initSchema(dbManager.db)
  })

  afterEach(async () => {
    dbManager.close()
    await rm(library, { recursive: true, force: true })
  })

  const addTags = (names: string[]) => {
    const insert = dbManager.db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)')
    for (const name of names) insert.run(name)
    return dbManager.db
      .prepare(`SELECT id, name FROM tags WHERE name IN (${names.map(() => '?').join(',')})`)
      .all(...names) as { id: number; name: string }[]
  }

  it('グループごとにタグをまとめ、名前順に返す', async () => {
    const tags = addTags(['smile', 'angry', 'blue', 'red'])
    const idOf = (name: string) => tags.find((tag) => tag.name === name)!.id

    await createTagGroup.run({ name: 'b-group', tagIds: [idOf('red'), idOf('blue')] })
    await createTagGroup.run({ name: 'a-group', tagIds: [idOf('smile')] })
    await createTagGroup.run({ name: 'empty', tagIds: [] })

    const groups = await getAllTagGroups.get()

    expect(groups.map((group) => group.name)).toEqual(['a-group', 'b-group', 'empty'])
    expect(groups.find((group) => group.name === 'a-group')!.tags.map((tag) => tag.name)).toEqual([
      'smile',
    ])
    expect(groups.find((group) => group.name === 'b-group')!.tags.map((tag) => tag.name)).toEqual([
      'blue',
      'red',
    ])
    expect(groups.find((group) => group.name === 'empty')!.tags).toEqual([])
  })

  it('画像を登録してもグループの取得結果は変わらない', async () => {
    const [tag] = addTags(['smile'])
    await createTagGroup.run({ name: 'group', tagIds: [tag.id] })
    await insertImagesBulk.run(['E:/images/a.png'])

    const groups = await getAllTagGroups.get()
    expect(groups[0].tags).toHaveLength(1)
  })
})
