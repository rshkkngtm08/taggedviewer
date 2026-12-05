import { ipcMain, shell, nativeImage } from 'electron'
import type { Settings } from '../../shared/types'
import dbManager, { getSettings, updateSettings } from '../db'
import { setTargetThreads } from '../services/QueueService'
import { setThumbnailQuality } from '../thumbnail-os'
import { watcherService } from '../services/WatcherService'
import { isAllowedMediaPath } from '../media-allow'
import { clearAutoSyncTimer } from './auto-sync-timer'

// ドラッグ中に元画像を読み込まないよう固定の小さなアイコンを使う
const DRAG_ICON = nativeImage.createFromDataURL(
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAHUlEQVR4nGNITvv4nxLMMGrA/9Ew+DgaBmnDIgwA72q5HynWD28AAAAASUVORK5CYII='
)

export function registerSettingsHandlers() {
  ipcMain.handle('shell:showItemInFolder', async (_, filepath: string) => {
    shell.showItemInFolder(filepath)
    return true
  })

  ipcMain.handle('shell:openExternal', async (_, url: string) => {
    try {
      const parsed = new URL(url)
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
      await shell.openExternal(url)
      return true
    } catch {
      return false
    }
  })

  ipcMain.handle('settings:get', async () => {
    if (!dbManager.isOpen()) return { threadCount: 2, language: 'en', thumbnailQuality: 'fast' }
    const settings = await getSettings.get()
    setTargetThreads(settings.threadCount)
    setThumbnailQuality(settings.thumbnailQuality ?? 'fast')
    return settings
  })

  ipcMain.handle('settings:set', async (_, settings: Partial<Settings>) => {
    if (settings.threadCount !== undefined) {
      setTargetThreads(settings.threadCount)
    }
    const newSettings = await updateSettings.run(settings)
    setThumbnailQuality(newSettings.thumbnailQuality ?? 'fast')

    // Handle watcher toggle
    if (settings.watchEnabled !== undefined) {
      if (settings.watchEnabled) {
        const libPath = dbManager.getCurrentLibraryPath()
        if (libPath) watcherService.start(libPath)
      } else {
        clearAutoSyncTimer()
        watcherService.stop()
      }
    }

    return newSettings
  })

  // レンダラーから来たパスは、開いているライブラリの登録済み画像だけを受け付ける
  const isLibraryImage = (filepath: unknown): filepath is string => {
    if (typeof filepath !== 'string' || !filepath || !dbManager.isOpen()) return false
    try {
      return isAllowedMediaPath(dbManager.db, filepath)
    } catch {
      return false
    }
  }

  ipcMain.handle('image:getMetadata', async (_, filepath: unknown) => {
    if (!isLibraryImage(filepath)) return null
    const { getImageMetadata } = await import('../services/MetadataService')
    return await getImageMetadata(filepath)
  })

  ipcMain.on('ondragstart', (event, filePath: unknown) => {
    if (!isLibraryImage(filePath)) return
    event.sender.startDrag({
      file: filePath,
      icon: DRAG_ICON,
    })
  })
}
