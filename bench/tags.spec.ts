import { test, expect } from '@playwright/test'
import type { Page } from '@playwright/test'
import { launchApp } from '../tests/e2e/launch'
import { createBenchLibrary, seedTaggedLibrary, writeGlobalSettings } from './library'

const IMAGES = 10_000
const TAGS = 10_000
const SEARCH_TERM = 'tag-99'

const percentile = (values: number[], p: number) => {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))]
}

const firstThumbSrc = (page: Page) =>
  page.evaluate(
    () => (document.querySelector('img[src^="media://"]') as HTMLImageElement | null)?.src ?? ''
  )

const tagItemCount = (page: Page) => page.locator('nav [data-index]').count()

/** サイドバーでフレームを記録しながらホイールスクロールする */
const scrollSidebar = async (page: Page, steps: number, stepPx: number) => {
  await page.mouse.move(120, 420)
  await page.evaluate(() => {
    const state = { frames: [] as number[], running: true, last: performance.now() }
    ;(window as unknown as { __tagRec: typeof state }).__tagRec = state
    const tick = (now: number) => {
      if (!state.running) return
      state.frames.push(now - state.last)
      state.last = now
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  })

  for (let i = 0; i < steps; i++) {
    await page.mouse.wheel(0, stepPx)
    await page.evaluate(
      () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    )
  }
  await page.waitForTimeout(300)

  return page.evaluate(() => {
    const state = (window as unknown as { __tagRec: { frames: number[]; running: boolean } })
      .__tagRec
    state.running = false
    return state.frames
  })
}

test(`大量タグでのサイドバー応答 (${TAGS.toLocaleString('en-US')} タグ)`, async () => {
  const lib = await createBenchLibrary({ images: IMAGES })
  seedTaggedLibrary(lib, { images: IMAGES, tagCount: TAGS, tagsPerImage: 20, popularTags: 5 })
  writeGlobalSettings(lib)
  console.log('[bench] ライブラリ作成完了')

  const app = await launchApp({ userData: lib.userData })

  try {
    const page = await app.firstWindow()
    await page.waitForLoadState('domcontentloaded')

    const launchStart = performance.now()
    await page.waitForSelector('nav [data-index]', { timeout: 120_000 })
    const tagFirstMs = performance.now() - launchStart
    console.log(`[bench] 起動 → 最初のタグ項目: ${tagFirstMs.toFixed(0)} ms`)

    await page.waitForFunction(
      () => {
        const img = document.querySelector('img[src^="media://"]') as HTMLImageElement | null
        return !!img && img.complete && img.naturalWidth > 0
      },
      undefined,
      { timeout: 60_000 }
    )

    // DOM が実際に小さいか (仮想化されているか) と、要素取得の所要時間
    const dom = await page.evaluate(() => ({
      nodes: document.querySelectorAll('*').length,
      navNodes: document.querySelectorAll('nav *').length,
      tagItems: document.querySelectorAll('nav [data-index]').length,
    }))
    const locatorStart = performance.now()
    const count = await tagItemCount(page)
    const locatorMs = performance.now() - locatorStart
    console.log(
      `[bench] DOM ${dom.nodes} ノード / nav 内 ${dom.navNodes} / 仮想化されたタグ ${dom.tagItems} 件` +
        ` / locator 取得 ${locatorMs.toFixed(0)} ms (件数 ${count})`
    )

    // 検索: 1 文字ずつ入力して、絞り込みが描画されるまで
    const search = page.locator('nav input[type="text"]')
    const typingStart = performance.now()
    await search.click()
    await search.pressSequentially(SEARCH_TERM, { delay: 0 })
    await page.waitForFunction(
      (term) => {
        const items = Array.from(document.querySelectorAll('nav [data-index]'))
        return (
          items.length > 0 &&
          items.length < 100 &&
          items.every((el) => (el.textContent || '').includes(term))
        )
      },
      SEARCH_TERM,
      { timeout: 30_000 }
    )
    const typingMs = performance.now() - typingStart
    const filtered = await tagItemCount(page)
    console.log(
      `[bench] 検索 "${SEARCH_TERM}" を 1 文字ずつ入力 → 絞り込み描画: ${typingMs.toFixed(0)} ms (${filtered} 件)`
    )

    // 絞り込んだタグをクリックして、グリッドが入れ替わるまで
    // (popular タグは全画像に付いていて絞り込みが変わらないので、検索結果のタグを使う)
    const before = await firstThumbSrc(page)
    const clickStart = performance.now()
    await page.locator('nav [data-index] button').first().click()
    await page.waitForFunction(
      (previous) => {
        const img = document.querySelector('img[src^="media://"]') as HTMLImageElement | null
        return !!img && img.src !== previous
      },
      before,
      { timeout: 30_000 }
    )
    const clickMs = performance.now() - clickStart
    console.log(`[bench] タグクリック → グリッド更新: ${clickMs.toFixed(0)} ms`)

    // 絞り込み解除
    const clearStart = performance.now()
    await search.fill('')
    await page.waitForFunction(() => document.querySelectorAll('nav [data-index]').length > 5, {
      timeout: 30_000,
    })
    console.log(`[bench] 検索解除 → 全タグ表示: ${(performance.now() - clearStart).toFixed(0)} ms`)

    // サイドバーのスクロール
    const frames = await scrollSidebar(page, 30, 300)
    const jank = frames.filter((ms) => ms > 32).length
    console.log(
      `[bench] サイドバーをスクロール: p50 ${percentile(frames, 0.5).toFixed(0)} ms / ` +
        `p95 ${percentile(frames, 0.95).toFixed(0)} ms / max ${Math.max(...frames).toFixed(0)} ms / ` +
        `32ms 超 ${jank} / 全 ${frames.length} フレーム`
    )
    console.log('')

    expect(filtered).toBeGreaterThan(0)
    expect(clickMs).toBeLessThan(60_000)
  } finally {
    await app.close()
    lib.cleanup()
  }
})
