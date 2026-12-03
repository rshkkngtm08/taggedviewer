import { test, expect } from '@playwright/test'
import { launchApp } from './launch'
import { createTestLibrary, switchToLibrary } from './fixtures'

test('library manual sync should work', async () => {
  const lib = await createTestLibrary()
  const electronApp = await launchApp({ userData: lib.userData })

  try {
    const window = await electronApp.firstWindow()
    await switchToLibrary(window, lib.root)

    // 1. Open settings (ボタンはアイコンのみで title にラベルを持つ)
    await window.click('button[title="Settings"], button[title="設定"]')

    // 2. Check if manual sync buttons are visible (supporting both EN and JA)
    const syncButton = window.locator(
      'button:has-text("Sync Library"), button:has-text("ライブラリの同期")'
    )
    await expect(syncButton).toBeVisible()

    const rescanButton = window.locator(
      'button:has-text("Rebuild Library"), button:has-text("ライブラリを再構築")'
    )
    await expect(rescanButton).toBeVisible()

    // 3. Trigger sync - it shouldn't crash with SqliteError
    // 座標クリックだとレイアウト変化でオーバーレイに当たりモーダルが閉じてしまうため、
    // 要素自体の click() を発火させる
    await syncButton.evaluate((el) => (el as HTMLButtonElement).click())
    await window.waitForTimeout(2000)

    // 4. Ensure the app is still responsive (can close settings)
    const cancelButton = window.locator('button:has-text("Cancel"), button:has-text("キャンセル")')
    await cancelButton.last().evaluate((el) => (el as HTMLButtonElement).click())
    await expect(syncButton).not.toBeVisible()
    await expect(window.locator('img[src^="media://"]').first()).toBeVisible({ timeout: 10000 })
  } finally {
    await electronApp.close().catch(() => {})
    lib.cleanup()
  }
})
