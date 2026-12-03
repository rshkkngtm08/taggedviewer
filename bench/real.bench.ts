// @vitest-environment node
/**
 * 実在のライブラリを対象にした計測。`BENCH_LIBRARY=<パス>` を渡したときだけ走る。
 * 画像ファイルは読むだけで、ライブラリ直下には DB を作らない (一時ディレクトリへ接続する)。
 */
import { join } from 'path'
import { tmpdir } from 'os'
import { mkdirSync, mkdtempSync, rmSync, statSync } from 'fs'
import { it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { getPath: () => join(tmpdir(), 'tv-real-userdata') },
}))

import dbManager, {
  addFilesInBatches,
  getAllImages,
  getImageCount,
  syncLibrary,
} from '../src/main/db'
import { scanDirectory } from '../src/main/scanner'
import { createThumbnailBuffer } from '../src/main/thumbnail'

const LIBRARY = process.env.BENCH_LIBRARY
// 'library' を指定すると、一時 DB ではなく実ライブラリ直下に DB を作る (アプリで開く前の準備)
const SEED_TARGET = process.env.BENCH_SEED_TARGET
const THUMB_SAMPLES = Math.max(1, Number(process.env.BENCH_THUMB_SAMPLES ?? 20))

const fakeWindow = {
  isDestroyed: () => false,
  webContents: { send: () => {} },
}

it.skipIf(!LIBRARY)(
  'measures a real library',
  async () => {
    const dbRoot = mkdtempSync(join(tmpdir(), 'tv-real-db-'))
    mkdirSync(join(dbRoot, '.taggedviewer'), { recursive: true })
    const writeToLibrary = SEED_TARGET === 'library'
    const targetRoot = writeToLibrary ? LIBRARY! : dbRoot

    try {
      dbManager.connect(targetRoot)

      const scanStart = performance.now()
      const files = await scanDirectory(LIBRARY!)
      const scanMs = performance.now() - scanStart

      const insertStart = performance.now()
      await addFilesInBatches(files)
      const insertMs = performance.now() - insertStart

      // アプリで開いたときにタグ付けキューが動き出さないよう、処理済みにしておく
      if (writeToLibrary) dbManager.db.prepare('UPDATE images SET processed = 1').run()

      const resyncStart = performance.now()
      await addFilesInBatches(files)
      const resyncMs = performance.now() - resyncStart

      const pageMedian = async (fn: () => Promise<unknown>, reps = 3) => {
        const samples: number[] = []
        for (let i = 0; i < reps; i++) {
          const start = performance.now()
          await fn()
          samples.push(performance.now() - start)
        }
        samples.sort((a, b) => a - b)
        return samples[Math.floor(samples.length / 2)]
      }

      const dateMs = await pageMedian(() => getAllImages.all(100, 0, 'date', 'desc'))
      const nameMs = await pageMedian(() => getAllImages.all(100, 0, 'name', 'asc'))
      const extMs = await pageMedian(() => getAllImages.all(100, 0, 'ext', 'desc'))
      const deepMs = await pageMedian(() =>
        getAllImages.all(100, Math.max(0, files.length - 100), 'date', 'desc')
      )
      const count = await getImageCount.get()

      const syncStart = performance.now()
      await syncLibrary.run(fakeWindow)
      const syncMs = performance.now() - syncStart

      // 実ファイルでサムネイル生成のコストを見る (等間隔にサンプリング)
      const step = Math.max(1, Math.floor(files.length / THUMB_SAMPLES))
      const samples: { path: string; ms: number; kb: number }[] = []
      for (let i = 0; i < files.length && samples.length < THUMB_SAMPLES; i += step) {
        const filePath = files[i].path
        const start = performance.now()
        const buffer = await createThumbnailBuffer(filePath)
        samples.push({
          path: filePath,
          ms: performance.now() - start,
          kb: Math.round(buffer.length / 1024),
        })
      }
      samples.sort((a, b) => a.ms - b.ms)
      // スクロールで 1 画面分をまとめて要求したときの伸び
      const burstPaths = samples.map((s) => s.path).slice(0, 8)
      const burstStart = performance.now()
      await Promise.all(burstPaths.map((filePath) => createThumbnailBuffer(filePath)))
      const burstMs = performance.now() - burstStart

      const thumbMedian = samples[Math.floor(samples.length / 2)]?.ms ?? 0
      const thumbP95 = samples[Math.floor(samples.length * 0.95)]?.ms ?? thumbMedian
      const sourceSizes = samples.map((s) => statSync(s.path).size)

      dbManager.db.pragma('wal_checkpoint(TRUNCATE)')
      const dbSizeMb =
        statSync(join(targetRoot, '.taggedviewer', 'taggedviewer.sqlite')).size / 1024 / 1024

      console.log(`\n実データ計測: ${LIBRARY}`)
      console.log(`- 画像 ${count.toLocaleString('en-US')} 枚 / DB ${dbSizeMb.toFixed(1)} MB`)
      console.log(`- スキャン (実ファイル走査): ${scanMs.toFixed(0)} ms`)
      console.log(`- 初回登録 (INSERT): ${insertMs.toFixed(0)} ms`)
      console.log(`- 再同期 (登録済みの再走査): ${resyncMs.toFixed(0)} ms`)
      console.log(
        `- 一覧 1 ページ目 (日付順 / 名前順 / 拡張子順): ${dateMs.toFixed(0)} / ${nameMs.toFixed(0)} / ${extMs.toFixed(0)} ms`
      )
      console.log(`- 一覧 深いページ (日付順): ${deepMs.toFixed(0)} ms`)
      console.log(`- 同期 1 回 (変更なし): ${syncMs.toFixed(0)} ms`)
      console.log(
        `- サムネイル生成 ${samples.length} 枚: 中央値 ${thumbMedian.toFixed(0)} ms / p95 ${thumbP95.toFixed(0)} ms` +
          ` (元画像 ${(Math.min(...sourceSizes) / 1024).toFixed(0)}〜${(Math.max(...sourceSizes) / 1024).toFixed(0)} KB)`
      )
      console.log(
        `- サムネイル ${burstPaths.length} 枚を並列: ${burstMs.toFixed(0)} ms (${(burstMs / burstPaths.length).toFixed(1)} ms/枚)`
      )
      console.log('')
    } finally {
      if (dbManager.isOpen()) dbManager.close()
      rmSync(dbRoot, { recursive: true, force: true })
    }
  },
  900_000
)
