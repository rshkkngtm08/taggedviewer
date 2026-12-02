import { test, expect } from '@playwright/test'
import { launchApp } from './launch'
import { createTestLibrary, switchToLibrary } from './fixtures'

test('should toggle favorite status in sidebar', async () => {
  const lib = await createTestLibrary()
  const electronApp = await launchApp({ userData: lib.userData })

  try {
    const window = await electronApp.firstWindow()
    await switchToLibrary(window, lib.root)

    // ラベルは ja/en の両方を許容する
    const favoriteButtons = window.locator(
      'button[aria-label*="favorites" i], button[aria-label*="お気に入り"]'
    )
    await expect(favoriteButtons.first()).toBeVisible({ timeout: 20000 })

    const firstTagBtn = favoriteButtons.first()
    const initialLabel = await firstTagBtn.getAttribute('aria-label')
    expect(initialLabel).toBeTruthy()

    // クリックでラベルが切り替わることを確認する (文言そのものはロケール依存)
    await firstTagBtn.click()
    await expect(firstTagBtn).not.toHaveAttribute('aria-label', initialLabel!, { timeout: 5000 })

    // 状態を変えたままにしない
    await firstTagBtn.click().catch(() => {})
    await expect(firstTagBtn).toHaveAttribute('aria-label', initialLabel!, { timeout: 5000 })
  } finally {
    await electronApp.close().catch(() => {})
    lib.cleanup()
  }
})
