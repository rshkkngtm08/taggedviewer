import { test, expect } from '@playwright/test'
import { launchApp } from '../tests/e2e/launch'
import { createBenchLibrary, seedTaggedLibrary, writeGlobalSettings } from './library'

const IMAGES = 10_000

test(`起動して最初の画像が出るまで (${IMAGES.toLocaleString('en-US')} 枚)`, async () => {
  const lib = await createBenchLibrary({ images: IMAGES })
  seedTaggedLibrary(lib, { images: IMAGES })
  writeGlobalSettings(lib)
  console.log('[bench] ライブラリ作成完了')

  const launchStart = performance.now()
  const app = await launchApp({ userData: lib.userData })
  app.process().stdout?.on('data', (d) => console.log(`[app] ${d.toString().trim()}`))
  app.process().stderr?.on('data', (d) => console.log(`[app:err] ${d.toString().trim()}`))

  try {
    const page = await app.firstWindow()
    const windowMs = performance.now() - launchStart
    page.on('console', (msg) => console.log(`[renderer] ${msg.text()}`))
    page.on('pageerror', (err) => console.log(`[renderer:error] ${err.message}`))
    console.log(`[bench] ウィンドウ: ${windowMs.toFixed(0)} ms`)

    await page.waitForLoadState('domcontentloaded')

    try {
      await page.waitForSelector('img[src^="media://"]', { timeout: 60_000 })
    } catch {
      const state = await page.evaluate(() => ({
        url: location.href,
        text: document.body.innerText.slice(0, 400),
        images: document.querySelectorAll('img').length,
        navItems: document.querySelectorAll('nav [data-index]').length,
      }))
      console.log('[bench] 画像が出ない:', JSON.stringify(state))
      await page.screenshot({ path: 'temp/bench-launch-failure.png' })
      throw new Error('first image did not appear')
    }
    await page.waitForFunction(
      () => {
        const img = document.querySelector('img[src^="media://"]') as HTMLImageElement | null
        return !!img && img.complete && img.naturalWidth > 0
      },
      undefined,
      { timeout: 60_000 }
    )
    const firstImageMs = performance.now() - launchStart
    const rendererMs = await page.evaluate(() => performance.now())
    console.log(`[bench] 最初のサムネイル: ${firstImageMs.toFixed(0)} ms`)

    await page.waitForSelector('nav [data-index]', { timeout: 60_000 })
    const tagsMs = performance.now() - launchStart

    const counts = await page.evaluate(() => ({
      thumbs: document.querySelectorAll('img[src^="media://"]').length,
      tagItems: document.querySelectorAll('nav [data-index]').length,
    }))

    console.log('\n起動計測 (10,000 枚 / 実ファイル + タグ付き DB)')
    console.log(`- 起動 → ウィンドウ: ${windowMs.toFixed(0)} ms`)
    console.log(`- 起動 → 最初のサムネイル表示: ${firstImageMs.toFixed(0)} ms`)
    console.log(`- 起動 → タグ一覧の描画: ${tagsMs.toFixed(0)} ms`)
    console.log(`- レンダラー内 performance.now(): ${rendererMs.toFixed(0)} ms`)
    console.log(`- 表示済みサムネイル: ${counts.thumbs} 件 / タグ項目: ${counts.tagItems} 件`)
    console.log('')

    expect(counts.thumbs).toBeGreaterThan(0)
  } finally {
    await app.close()
    lib.cleanup()
  }
})
