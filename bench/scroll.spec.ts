import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp } from '../tests/e2e/launch'
import { createBenchLibrary, seedTaggedLibrary, writeGlobalSettings } from './library'

const IMAGES = 10_000
const STEPS = 40
const STEP_PX = 400

interface ScrollSample {
  frames: number[]
  thumbs: number
  loaded: number
  srcsChanged: boolean
  scrollTopStart: number
  scrollTopEnd: number
}

/** サムネイルの祖父をたどってグリッドのスクローラーを見つける */
const initGrid = (page: Page) =>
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
    ;(window as unknown as { __gridScroller: HTMLElement }).__gridScroller = el
    const rect = el.getBoundingClientRect()
    return {
      x: rect.x + rect.width / 2,
      y: rect.y + rect.height / 2,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      scrollTop: el.scrollTop,
    }
  })

const readScrollTop = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __gridScroller: HTMLElement }).__gridScroller.scrollTop
  )

const readSrcs = (page: Page) =>
  page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLImageElement>('img[src^="media://"]'))
      .slice(0, 3)
      .map((img) => img.src)
  )

const percentile = (values: number[], p: number) => {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

const startRecorder = (page: Page) =>
  page.evaluate(() => {
    const state = { frames: [] as number[], running: true, last: performance.now() }
    ;(window as unknown as { __scrollRec: typeof state }).__scrollRec = state
    const tick = (now: number) => {
      if (!state.running) return
      state.frames.push(now - state.last)
      state.last = now
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })

const stopRecorder = (page: Page) =>
  page.evaluate(() => {
    const state = (window as unknown as { __scrollRec: { frames: number[]; running: boolean } })
      .__scrollRec
    state.running = false
    const images = Array.from(document.querySelectorAll<HTMLImageElement>('img[src^="media://"]'))
    return {
      frames: state.frames,
      thumbs: images.length,
      loaded: images.filter((img) => img.complete && img.naturalWidth > 0).length,
      srcs: images.slice(0, 3).map((img) => img.src),
    }
  })

/** ホイールでグリッドを scrollPx ずつ steps 回スクロールし、その間のフレーム時間を返す */
const scrollPass = async (page: Page, steps: number, scrollPx: number): Promise<ScrollSample> => {
  const srcsBefore = await readSrcs(page)
  const grid = await initGrid(page)
  await page.mouse.move(grid.x, grid.y)
  const scrollTopStart = await readScrollTop(page)
  await startRecorder(page)

  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, scrollPx)
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    )
  }
  // 最後の描画とサムネイルの到着を待つ
  await page.waitForTimeout(500)

  const after = await stopRecorder(page)
  return {
    frames: after.frames,
    thumbs: after.thumbs,
    loaded: after.loaded,
    srcsChanged: srcsBefore.join('|') !== after.srcs.join('|'),
    scrollTopStart,
    scrollTopEnd: await readScrollTop(page),
  }
}

const report = (label: string, sample: ScrollSample) => {
  const jank = sample.frames.filter((ms) => ms > 32).length
  console.log(
    `[bench] ${label}: p50 ${percentile(sample.frames, 0.5).toFixed(0)} ms / ` +
      `p95 ${percentile(sample.frames, 0.95).toFixed(0)} ms / ` +
      `max ${Math.max(...sample.frames).toFixed(0)} ms / ` +
      `32ms 超 ${jank} フレーム / 全 ${sample.frames.length} フレーム / ` +
      `サムネイル ${sample.loaded}/${sample.thumbs} 枚 / ` +
      `scrollTop ${sample.scrollTopStart.toFixed(0)}→${sample.scrollTopEnd.toFixed(0)} / ` +
      `先頭 ${sample.srcsChanged ? '変化あり' : '変化なし'}`
  )
  return jank
}

test(`スクロール時のフレーム時間 (${IMAGES.toLocaleString('en-US')} 枚)`, async () => {
  const lib = await createBenchLibrary({ images: IMAGES })
  seedTaggedLibrary(lib, { images: IMAGES })
  writeGlobalSettings(lib)
  console.log('[bench] ライブラリ作成完了')

  const app = await launchApp({ userData: lib.userData })

  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    await page.waitForFunction(
      () => {
        const img = document.querySelector('img[src^="media://"]') as HTMLImageElement | null
        return !!img && img.complete && img.naturalWidth > 0
      },
      undefined,
      { timeout: 60_000 }
    )

    // 1 回目はサムネイルキャッシュが空 (cold)。2 回目はキャッシュ済み (warm)
    const cold = await scrollPass(page, STEPS, STEP_PX)
    report('cold (未キャッシュ)', cold)

    const warm = await scrollPass(page, STEPS, -STEP_PX)
    report('warm (キャッシュ)', warm)

    // スクロールが効いていないと「速い」だけの無意味な計測になるので確認する
    expect(cold.loaded).toBeGreaterThan(0)
    expect(cold.srcsChanged).toBe(true)
    expect(warm.srcsChanged).toBe(true)
  } finally {
    await app.close()
    lib.cleanup()
  }
})
