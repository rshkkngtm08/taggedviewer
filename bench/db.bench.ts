// @vitest-environment node
import { join } from 'path'
import { tmpdir } from 'os'
import { statSync } from 'fs'
import { it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getPath: () => join(tmpdir(), 'tv-bench-userdata'),
  },
}))

import dbManager, {
  addFilesInBatches,
  getImageCount,
  getAllImages,
  getAllTags,
  getImagesByTags,
  getImagesByTagsCount,
  getTagsForImage,
  invalidateTagsCache,
  processImageResultsBulk,
  syncLibrary,
} from '../src/main/db'
import { scanDirectory } from '../src/main/scanner'
import { createBenchLibrary, type BenchLibrary } from './library'

const SCALES = [1_000, 10_000]
const TAG_COUNT = 2_000
const TAGS_PER_IMAGE = 20
const POPULAR_TAGS = 5
const REPEATS = 3

const results = new Map<string, number[]>()
const info: string[] = []

const record = (label: string, scaleIndex: number, ms: number) => {
  if (!results.has(label)) results.set(label, [])
  results.get(label)![scaleIndex] = ms
}

const median = async (fn: () => unknown) => {
  const samples: number[] = []
  for (let i = 0; i < REPEATS; i++) {
    const start = performance.now()
    await fn()
    samples.push(performance.now() - start)
  }
  samples.sort((a, b) => a - b)
  return samples[Math.floor(samples.length / 2)]
}

const fakeWindow = {
  isDestroyed: () => false,
  webContents: { send: () => {} },
}

const runScale = async (scale: number, scaleIndex: number) => {
  const lib: BenchLibrary = await createBenchLibrary({
    images: scale,
    directories: 20,
    tagCount: TAG_COUNT,
    tagsPerImage: TAGS_PER_IMAGE,
    popularTags: POPULAR_TAGS,
  })

  try {
    dbManager.connect(lib.root)

    const scanStart = performance.now()
    const files = await scanDirectory(lib.root)
    record('スキャン (実ファイル走査)', scaleIndex, performance.now() - scanStart)

    const insertStart = performance.now()
    await addFilesInBatches(files)
    record('初回登録 (INSERT)', scaleIndex, performance.now() - insertStart)

    const resyncStart = performance.now()
    await addFilesInBatches(files)
    record('再同期 (登録済みの再走査)', scaleIndex, performance.now() - resyncStart)

    const images = await getAllImages.all(scale, 0, 'date', 'desc')
    const tagStart = performance.now()
    await processImageResultsBulk.run(
      images.map((img, i) => ({
        imageId: img.id,
        tagNames: Array.from(
          { length: TAGS_PER_IMAGE },
          (_, j) => `tag-${String((i * 7 + j * 13) % TAG_COUNT).padStart(4, '0')}`
        ),
      }))
    )
    record('タグ付け結果の一括書き込み', scaleIndex, performance.now() - tagStart)

    // 絞り込みクエリ用に頻出タグを全画像へ付ける (セットアップ、計測対象外)
    dbManager.db.transaction(() => {
      const link = dbManager.db.prepare(
        'INSERT OR IGNORE INTO image_tags (image_id, tag_id, score) VALUES (?, ?, 1.0)'
      )
      for (let p = 0; p < POPULAR_TAGS; p++) {
        const name = `popular-${p}`
        dbManager.db.prepare('INSERT OR IGNORE INTO tags (name) VALUES (?)').run(name)
        const tagId = (
          dbManager.db.prepare('SELECT id FROM tags WHERE name = ?').get(name) as {
            id: number
          }
        ).id
        for (const img of images) link.run(img.id, tagId)
      }
    })()
    invalidateTagsCache()

    record(
      'タグ一覧 (コールド)',
      scaleIndex,
      await median(async () => {
        invalidateTagsCache()
        await getAllTags.all()
      })
    )
    invalidateTagsCache()
    await getAllTags.all()
    record('タグ一覧 (キャッシュ)', scaleIndex, await median(() => getAllTags.all()))

    record('一覧 1 ページ目 (日付順)', scaleIndex, await median(() => getAllImages.all(100, 0)))
    record(
      '一覧 深いページ (日付順)',
      scaleIndex,
      await median(() => getAllImages.all(100, Math.max(0, scale - 100)))
    )
    record(
      '一覧 1 ページ目 (名前順)',
      scaleIndex,
      await median(() => getAllImages.all(100, 0, 'name'))
    )
    record(
      '一覧 1 ページ目 (拡張子順)',
      scaleIndex,
      await median(() => getAllImages.all(100, 0, 'ext'))
    )
    record(
      '一覧 1 ページ目 (ランダム)',
      scaleIndex,
      await median(() => getAllImages.all(100, 0, 'random'))
    )

    record(
      'タグ絞り込み 1 タグ',
      scaleIndex,
      await median(() => getImagesByTags.get({ tagNames: ['popular-0'] }))
    )
    record(
      'タグ絞り込み 3 タグ AND',
      scaleIndex,
      await median(() => getImagesByTags.get({ tagNames: ['popular-0', 'popular-1', 'popular-2'] }))
    )
    record(
      'タグ絞り込み件数',
      scaleIndex,
      await median(() =>
        getImagesByTagsCount.get({ tagNames: ['popular-0', 'popular-1', 'popular-2'] })
      )
    )

    const sample = await getAllImages.all(100, 0)
    record(
      '画像 1 枚のタグ取得',
      scaleIndex,
      await median(() => getTagsForImage.get({ imageId: sample[0].id }))
    )
    record('件数取得', scaleIndex, await median(() => getImageCount.get()))

    const syncStart = performance.now()
    await syncLibrary.run(fakeWindow)
    record('同期 1 回 (変更なし)', scaleIndex, performance.now() - syncStart)

    const count = await getImageCount.get()
    const tagRows = (
      dbManager.db.prepare('SELECT COUNT(*) as c FROM image_tags').get() as { c: number }
    ).c
    dbManager.db.pragma('wal_checkpoint(TRUNCATE)')
    const dbPath = join(lib.root, '.taggedviewer', 'taggedviewer.sqlite')
    const sizeMb = statSync(dbPath).size / 1024 / 1024
    info.push(
      `${scale.toLocaleString('en-US')} 枚: images=${count}, image_tags=${tagRows.toLocaleString('en-US')}, DB=${sizeMb.toFixed(1)} MB`
    )
  } finally {
    if (dbManager.isOpen()) dbManager.close()
    lib.cleanup()
  }
}

it('measures library scale', async () => {
  for (const [index, scale] of SCALES.entries()) {
    await runScale(scale, index)
  }

  const header = `| 項目 | ${SCALES.map((s) => `${s.toLocaleString('en-US')} 枚`).join(' | ')} |`
  const divider = `| :--- | ${SCALES.map(() => '---:').join(' | ')} |`
  const rows = [...results.entries()]
    .map(
      ([label, values]) => `| ${label} | ${values.map((ms) => `${ms.toFixed(2)} ms`).join(' | ')} |`
    )
    .join('\n')

  console.log(`\n${header}\n${divider}\n${rows}\n`)
  for (const line of info) console.log(`- ${line}`)
  console.log('')
}, 600_000)
