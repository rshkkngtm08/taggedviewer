import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import {
  copyFileSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'fs'
import { tmpdir } from 'os'
import { basename, join } from 'path'
import Database from 'better-sqlite3'
import { launchApp } from '../tests/e2e/launch'

/**
 * 登録直後のサムネイル先読み (warmImportedThumbnails) の A/B。
 *
 * `BENCH_LIBRARY` の実画像を先頭から N 枚、空の一時ライブラリへ取り込み、
 * `lib:sync` で登録したときの「取り込み開始 → 1 画面分のサムネイルが揃うまで」と
 * 「タグ付けが終わるまで」、さらに 2 画面目以降をスクロールしたときのデコード待ちを測る。
 * 先読みなしは `TAGGEDVIEWER_DISABLE_IMPORT_WARM=1` で同じビルドのまま切り替える。
 *
 * 実ライブラリは読むだけで、DB もファイルも書き換えない (一時ディレクトリで動かす)。
 */
const LIBRARY = process.env.BENCH_LIBRARY
const IMAGES = Math.max(24, Number(process.env.BENCH_IMAGES ?? 120))
const REPS = Math.max(1, Number(process.env.BENCH_REPS ?? 2))
type Mode = 'on' | 'off'

const STAGING = join(tmpdir(), 'tv-warm-ab-staging')

/** 実ライブラリから先頭 N 枚を一時ディレクトリへコピーし、そのパスを返す */
function prepareStaging(): string[] {
  if (!LIBRARY) return []
  const names = readdirSync(LIBRARY)
    .filter((name) => /\.(png|jpe?g)$/i.test(name))
    .sort()
    .slice(0, IMAGES)
  const files = names.map((name) => join(STAGING, name))
  const ready =
    files.length === IMAGES &&
    names.every((name, i) => {
      try {
        return statSync(files[i]).size === statSync(join(LIBRARY, name)).size
      } catch {
        return false
      }
    })
  if (!ready) {
    rmSync(STAGING, { recursive: true, force: true })
    mkdirSync(STAGING, { recursive: true })
    names.forEach((name, i) => copyFileSync(join(LIBRARY, name), files[i]))
  }

  // モデルはプロジェクト (別ボリューム) にあるので、一度だけ一時領域へコピーする
  const modelSource = join(process.cwd(), 'out', 'test-user-data', 'models')
  const modelStaging = join(STAGING, 'models')
  mkdirSync(modelStaging, { recursive: true })
  for (const name of readdirSync(modelSource)) {
    const target = join(modelStaging, name)
    try {
      if (statSync(target).size === statSync(join(modelSource, name)).size) continue
    } catch {
      // 無ければコピーする
    }
    copyFileSync(join(modelSource, name), target)
  }
  return files
}

/** 実行ごとに空のライブラリと userData (モデルだけ本物) を作る */
function prepareRun(mode: Mode, files: string[]) {
  const lib = mkdtempSync(join(tmpdir(), `tv-warm-lib-${mode}-`))
  for (const file of files) linkSync(file, join(lib, basename(file)))

  const userData = mkdtempSync(join(tmpdir(), `tv-warm-ud-${mode}-`))
  writeFileSync(
    join(userData, 'global-settings.json'),
    JSON.stringify({ recentLibraries: [lib], lastOpenLibrary: lib }, null, 2)
  )

  // タグ付けは userData/models のモデルを使う。毎回コピーせず一時領域からハードリンクする
  const modelSource = join(STAGING, 'models')
  const modelTarget = join(userData, 'models')
  mkdirSync(modelTarget, { recursive: true })
  for (const name of readdirSync(modelSource)) {
    linkSync(join(modelSource, name), join(modelTarget, name))
  }
  return { lib, userData }
}

const median = (values: number[]) => {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

const invoke = (page: import('@playwright/test').Page) =>
  page.evaluate(() =>
    (
      window as unknown as {
        electron: { ipcRenderer: { invoke: (channel: string) => Promise<unknown> } }
      }
    ).electron.ipcRenderer.invoke('lib:sync')
  )

interface RunResult {
  rep: number
  windowMs: number
  syncMs: number
  thumbsMs: number
  launchToThumbsMs: number
  thumbCount: number
  /** 2 画面目以降、スクロールしてから画面内のサムネイルが揃うまでの ms */
  scrollScreens: number[]
  tagDoneMs: number
  tagPerImageMs: number
  processed: number
  total: number
  images: number
}

const readThumbSrcs = (page: Page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLImageElement>('img[src^="media://"]')).map(
      (img) => img.src
    )
  )

/** サムネイルの祖父をたどってグリッドのスクローラーを見つけ、ホイール位置と 1 画面分の高さを返す */
const findGrid = (page: Page) =>
  page.evaluate(() => {
    const img = document.querySelector('img[src^="media://"]') as HTMLElement | null
    if (!img) throw new Error('thumbnail not found')

    let el: HTMLElement | null = img.parentElement
    while (el) {
      const style = getComputedStyle(el)
      const scrollable = style.overflowY === 'auto' || style.overflowY === 'scroll'
      if (scrollable && el.scrollHeight > el.clientHeight + 50) break
      el = el.parentElement
    }
    if (!el) throw new Error('grid scroller not found')
    const rect = el.getBoundingClientRect()
    return {
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
      viewportHeight: el.clientHeight,
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
    }
  })

/**
 * 1 画面分ずつスクロールし、そのつど「新しいサムネイルが DOM に現れ、画面内がすべて
 * デコードされるまで」を測る。仮想リストは前の画面も残すので、増えた src を
 * 見てから全デコードを待つ (古い DOM のまま「揃った」と判定しないため)。
 */
async function measureScrollScreens(page: Page, steps: number): Promise<number[]> {
  const grid = await findGrid(page)
  await page.mouse.move(grid.x, grid.y)

  const screens: number[] = []
  let scrollTop = grid.scrollTop
  for (let step = 0; step < steps; step++) {
    const before = await readThumbSrcs(page)
    const start = performance.now()
    await page.mouse.wheel(0, grid.viewportHeight)

    // 新しい行がマウントされたことを先に確かめる
    await page.waitForFunction(
      (previous: string[]) => {
        const now = Array.from(
          document.querySelectorAll<HTMLImageElement>('img[src^="media://"]')
        ).map((img) => img.src)
        return now.some((src) => !previous.includes(src))
      },
      before,
      { timeout: 30_000 }
    )
    // 画面に見えている画像 (前の画面 + 今回の画面) がすべてデコードされるまで
    await page.waitForFunction(
      () => {
        const images = Array.from(
          document.querySelectorAll<HTMLImageElement>('img[src^="media://"]')
        )
        return images.length > 0 && images.every((img) => img.complete && img.naturalWidth > 0)
      },
      undefined,
      { timeout: 120_000 }
    )
    screens.push(performance.now() - start)

    const next = await findGrid(page)
    // スクロールが効いていないと「速い」だけの無意味な計測になる
    if (next.scrollTop <= scrollTop) throw new Error(`grid did not scroll at step ${step + 1}`)
    scrollTop = next.scrollTop
  }
  return screens
}

async function runOnce(mode: Mode, rep: number, files: string[]): Promise<RunResult> {
  const { lib, userData } = prepareRun(mode, files)
  process.env.TAGGEDVIEWER_DISABLE_IMPORT_WARM = mode === 'off' ? '1' : ''
  const launchStart = performance.now()
  const app = await launchApp({ userData })
  app.process().stdout?.on('data', (data) => {
    const line = data.toString()
    if (line.includes('[Thumbnail]')) console.log(`[${mode}] ${line.trim()}`)
  })
  app.process().stderr?.on('data', (data) => {
    const line = data.toString()
    if (/error/i.test(line)) console.log(`[${mode}:err] ${line.trim()}`)
  })

  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    const windowMs = performance.now() - launchStart
    await page.waitForTimeout(300)

    const importStart = performance.now()
    await invoke(page)
    const syncMs = performance.now() - importStart

    await page.waitForFunction(
      () => {
        const images = Array.from(
          document.querySelectorAll<HTMLImageElement>('img[src^="media://"]')
        )
        return images.length > 0 && images.every((img) => img.complete && img.naturalWidth > 0)
      },
      undefined,
      { timeout: 180_000 }
    )
    const thumbsMs = performance.now() - importStart
    const launchToThumbsMs = performance.now() - launchStart
    const thumbCount = await page.locator('img[src^="media://"]').count()
    // 2 画面目以降。タグ付けは裏で続いたまま、初見のスクロールを再現する
    const steps = Math.max(1, Math.min(4, Math.floor(files.length / 24) - 1))
    const scrollScreens = await measureScrollScreens(page, steps)

    // タグ付けの完了は、書き込み済みの processed 件数で見る (IPC に完了通知はない)
    const dbPath = join(lib, '.taggedviewer', 'taggedviewer.sqlite')
    let db: Database.Database | null = null
    let processed = 0
    let total = 0
    const tagDeadline = Date.now() + 600_000
    while (Date.now() < tagDeadline) {
      if (!db && existsSync(dbPath)) {
        db = new Database(dbPath, { readonly: true, fileMustExist: true })
      }
      if (db) {
        try {
          processed = (
            db.prepare('SELECT COUNT(*) c FROM images WHERE processed = 1').get() as {
              c: number
            }
          ).c
          total = (db.prepare('SELECT COUNT(*) c FROM images').get() as { c: number }).c
        } catch {
          // スキーマ作成中は読めないことがある
        }
      }
      if (processed >= files.length) break
      await page.waitForTimeout(100)
    }
    const tagDoneMs = performance.now() - importStart
    db?.close()

    return {
      rep,
      windowMs,
      syncMs,
      thumbsMs,
      launchToThumbsMs,
      thumbCount,
      scrollScreens,
      tagDoneMs,
      tagPerImageMs: (tagDoneMs - syncMs) / files.length,
      processed,
      total,
      images: files.length,
    }
  } finally {
    await app.close()
    rmSync(lib, { recursive: true, force: true })
    rmSync(userData, { recursive: true, force: true })
  }
}

test(`先読み有無の取り込み A/B (${IMAGES} 枚 × ${REPS} 回)`, async () => {
  test.skip(!LIBRARY, 'BENCH_LIBRARY が未設定')
  test.setTimeout(1_800_000)

  const files = prepareStaging()
  const results: Record<Mode, RunResult[]> = { on: [], off: [] }

  // 1 回目はコピー直後の I/O で遅れるので捨てる
  await runOnce('on', 0, files)

  // 実行順の偏りを消すため、回ごとに on/off を入れ替える
  for (let rep = 1; rep <= REPS; rep++) {
    const order: Mode[] = rep % 2 === 1 ? ['on', 'off'] : ['off', 'on']
    for (const mode of order) {
      const result = await runOnce(mode, rep, files)
      results[mode].push(result)
      console.log(`[ab] ${mode} ${JSON.stringify(result)}`)
      expect(result.processed).toBe(files.length)
    }
  }

  const summarize = (mode: Mode) => ({
    thumbsMs: median(results[mode].map((r) => r.thumbsMs)),
    launchToThumbsMs: median(results[mode].map((r) => r.launchToThumbsMs)),
    syncMs: median(results[mode].map((r) => r.syncMs)),
    tagDoneMs: median(results[mode].map((r) => r.tagDoneMs)),
    tagPerImageMs: median(results[mode].map((r) => r.tagPerImageMs)),
    scroll2Ms: median(results[mode].map((r) => r.scrollScreens[0] ?? 0)),
    scrollLastMs: median(
      results[mode].map((r) => r.scrollScreens[r.scrollScreens.length - 1] ?? 0)
    ),
    scrollTotalMs: median(results[mode].map((r) => r.scrollScreens.reduce((a, b) => a + b, 0))),
  })
  const on = summarize('on')
  const off = summarize('off')
  const diff = (a: number, b: number) => (b === 0 ? 0 : ((a - b) / b) * 100)
  console.log('\n先読み A/B (中央値)')
  console.log('| 項目 | 先読みあり | 先読みなし | 差 |')
  console.log('| --- | ---: | ---: | ---: |')
  for (const key of Object.keys(on) as (keyof typeof on)[]) {
    console.log(
      `| ${key} | ${on[key].toFixed(1)} | ${off[key].toFixed(1)} | ${diff(on[key], off[key]).toFixed(1)}% |`
    )
  }
  console.log('')
  rmSync(STAGING, { recursive: true, force: true })
})
