import { test, expect } from '@playwright/test'
import { launchApp } from './launch'
import { createTestLibrary, switchToLibrary } from './fixtures'

test('should load images successfully', async () => {
  const lib = await createTestLibrary()
  const electronApp = await launchApp({ userData: lib.userData })

  try {
    const window = await electronApp.firstWindow()
    await switchToLibrary(window, lib.root)

    await window.waitForSelector('img[src^="media://"]', { timeout: 20000 })

    // 仮想リストは再描画で要素が差し替わるため、ElementHandle ではなく一括で評価する
    await window
      .waitForFunction(
        () => {
          const imgs = Array.from(document.querySelectorAll('img[src^="media://"]'))
          return imgs.length >= 2 && imgs.every((img) => (img as HTMLImageElement).complete)
        },
        { timeout: 20000 }
      )
      .catch(() => {})

    const infos = await window.locator('img[src^="media://"]').evaluateAll((nodes) =>
      nodes.map((node) => {
        const img = node as HTMLImageElement
        return { complete: img.complete, naturalWidth: img.naturalWidth, src: img.src }
      })
    )

    console.log(`Found ${infos.length} media images`)
    expect(infos.length).toBeGreaterThanOrEqual(2)
    for (const info of infos) {
      expect(info.naturalWidth, `Image failed to load (Width 0): ${info.src}`).toBeGreaterThan(0)
    }
  } finally {
    // 失敗してもアプリを残さない (単一インスタンスロックで後続テストが道連れになる)
    await electronApp.close().catch(() => {})
    lib.cleanup()
  }
})
