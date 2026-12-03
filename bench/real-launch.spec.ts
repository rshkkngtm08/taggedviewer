import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { launchApp } from '../tests/e2e/launch'

/**
 * 実在のライブラリをアプリで開いたときの計測。`BENCH_LIBRARY=<パス>` のときだけ走る。
 * ライブラリ直下に `.taggedviewer/taggedviewer.sqlite` を作る (アプリの通常動作)。
 * サムネイルキャッシュは一時 userData に置くので、実ユーザーの設定は触らない。
 */
const LIBRARY = process.env.BENCH_LIBRARY
const STEPS = 20
const STEP_PX = 500

const percentile = (values: number[], p: number) => {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

const startRecorder = (page: Page) =>
  page.evaluate(() => {
    const state = { frames: [] as number[], running: true, last: performance.now() }
    ;(window as unknown as { __realRec: typeof state }).__realRec = state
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
    const state = (window as unknown as { __realRec: { frames: number[]; running: boolean } })
      .__realRec
    state.running = false
    const images = Array.from(document.querySelectorAll<HTMLImageElement>('img[src^="media://"]'))
    return {
      frames: state.frames,
      thumbs: images.length,
      loaded: images.filter((img) => img.complete && img.naturalWidth > 0).length,
    }
  })

/** ホイールでスクロールし、その間のフレーム時間とサムネイル読込を返す */
const scrollPass = async (page: Page, steps: number, scrollPx: number) => {
  const before = await page.evaluate(
    () => (document.querySelector('img[src^="media://"]') as HTMLImageElement | null)?.src ?? ''
  )
  await startRecorder(page)
  await page.mouse.move(600, 400)

  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, scrollPx)
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    )
  }
  await page.waitForTimeout(1500)

  const after = await stopRecorder(page)
  const afterSrc = await page.evaluate(
    () => (document.querySelector('img[src^="media://"]') as HTMLImageElement | null)?.src ?? ''
  )
  return { ...after, changed: before !== afterSrc }
}

test(`実ライブラリの起動とスクロール`, async () => {
  test.skip(!LIBRARY, 'BENCH_LIBRARY が未設定')

  const userData = mkdtempSync(join(tmpdir(), 'tv-real-launch-'))
  writeFileSync(
    join(userData, 'global-settings.json'),
    JSON.stringify({ recentLibraries: [LIBRARY], lastOpenLibrary: LIBRARY }, null, 2)
  )

  const launchStart = performance.now()
  const app = await launchApp({ userData })
  app.process().stdout?.on('data', (d) => console.log(`[app] ${d.toString().trim()}`))
  app.process().stderr?.on('data', (d) => console.log(`[app:err] ${d.toString().trim()}`))

  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')
    const windowMs = performance.now() - launchStart

    await page.waitForFunction(
      () => {
        const img = document.querySelector('img[src^="media://"]') as HTMLImageElement | null
        return !!img && img.complete && img.naturalWidth > 0
      },
      undefined,
      { timeout: 120_000 }
    )
    const firstThumbMs = performance.now() - launchStart

    // 1 画面分のサムネイルが揃うまで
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
    const allVisibleMs = performance.now() - launchStart
    const thumbCount = await page.locator('img[src^="media://"]').count()

    // 1 回目はサムネイル未キャッシュ (cold)、戻りが 2 回目 (warm)
    const cold = await scrollPass(page, STEPS, STEP_PX)
    const warm = await scrollPass(page, STEPS, -STEP_PX)

    const describePass = (label: string, pass: typeof cold) =>
      `- スクロール ${label} ${STEPS} ステップ: p50 ${percentile(pass.frames, 0.5).toFixed(0)} ms / ` +
      `p95 ${percentile(pass.frames, 0.95).toFixed(0)} ms / max ${Math.max(...pass.frames).toFixed(0)} ms / ` +
      `32ms 超 ${pass.frames.filter((ms) => ms > 32).length} フレーム / ` +
      `サムネイル ${pass.loaded}/${pass.thumbs} 枚`

    console.log(`\n実ライブラリ計測: ${LIBRARY}`)
    console.log(`- 起動 → ウィンドウ: ${windowMs.toFixed(0)} ms`)
    console.log(`- 起動 → 最初のサムネイル: ${firstThumbMs.toFixed(0)} ms`)
    console.log(`- 起動 → 表示中 ${thumbCount} 枚が全部デコード: ${allVisibleMs.toFixed(0)} ms`)
    console.log(describePass('cold (未キャッシュ)', cold))
    console.log(describePass('warm (キャッシュ)', warm))
    console.log('')

    expect(cold.thumbs).toBeGreaterThan(0)
    expect(cold.changed).toBe(true)
    expect(warm.changed).toBe(true)
  } finally {
    await app.close()
    rmSync(userData, { recursive: true, force: true })
  }
})
