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
  getAllTags,
  getSmartFolders,
  insertImagesBulk,
  mergeTags,
  processImageResultsBulk,
  renameTag,
  saveSmartFolder,
} from '../src/main/db'

const tagId = async (name: string) => {
  const tags = await getAllTags.all()
  const tag = tags.find((candidate) => candidate.name === name)
  if (!tag) throw new Error(`tag not found: ${name}`)
  return tag.id
}

describe('スマートフォルダの追従', () => {
  const testLibPath = join(tmpdir(), `taggedviewer-follow-${process.pid}`)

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
    // clearDatabase はスマートフォルダを消さないので、テストごとに空にする
    dbManager.db.prepare('DELETE FROM smart_folders').run()
    const [image] = await insertImagesBulk.run(['C:/library/follow.png'])
    await processImageResultsBulk.run([{ imageId: image.id, tagNames: ['cat', 'dog', 'lowres'] }])
  })

  it('タグを改名すると保存済みの条件も置き換わる', async () => {
    await saveSmartFolder.run({
      name: 'cats',
      filter: { all: ['cat'], any: ['dog'], none: ['lowres'] },
    })

    const result = await renameTag.run({ tagId: await tagId('cat'), name: 'kitten' })
    expect(result.success).toBe(true)

    const [folder] = await getSmartFolders.get()
    expect(folder.filter).toEqual({ all: ['kitten'], any: ['dog'], none: ['lowres'] })
  })

  it('タグを統合すると保存済みの条件も統合先に置き換わる', async () => {
    await saveSmartFolder.run({
      name: 'dogs',
      filter: { all: [], any: ['dog'], none: ['lowres'] },
    })

    const result = await mergeTags.run({
      sourceId: await tagId('dog'),
      targetId: await tagId('cat'),
    })
    expect(result.merged).toBe(true)

    const [folder] = await getSmartFolders.get()
    expect(folder.filter).toEqual({ all: [], any: ['cat'], none: ['lowres'] })
  })

  it('関係ないタグの改名では条件を書き換えない', async () => {
    await saveSmartFolder.run({ name: 'cats', filter: { all: ['cat'], any: [], none: [] } })
    const [before] = await getSmartFolders.get()

    await renameTag.run({ tagId: await tagId('dog'), name: 'wolf' })

    const [after] = await getSmartFolders.get()
    expect(after.filter).toEqual(before.filter)
  })
})
