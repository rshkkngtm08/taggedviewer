import { BrowserWindow } from 'electron'
import dbManager, { getSettings, syncLibrary } from './db'
import { processQueue, stopQueueAndWait } from './services/QueueService'
import { setThumbnailQuality } from './thumbnail-os'
import { cancelWarmThumbnails, warmImportedThumbnails } from './thumbnail-pipeline'
import { runPromptIndex, stopPromptIndex } from './prompt-index-runner'
import { globalSettings } from './GlobalSettings'
import { watcherService } from './services/WatcherService'
import { clearAutoSyncTimer, setAutoSyncTimer } from './ipc/auto-sync-timer'
import type { IpcContext } from './ipc/context'
import { registerAppHandlers } from './ipc/app'
import { registerImageHandlers } from './ipc/images'
import { registerLibraryHandlers } from './ipc/library'
import { registerPromptHandlers } from './ipc/prompts'
import { registerSettingsHandlers } from './ipc/settings'
import { registerTagHandlers } from './ipc/tags'

let promptIndexTimer: NodeJS.Timeout | null = null
let currentWindow: BrowserWindow
let ipcHandlersRegistered = false

/** プロンプト索引は起動直後の描画と競合しないよう遅らせて始める */
function schedulePromptIndex() {
  if (promptIndexTimer) clearTimeout(promptIndexTimer)
  promptIndexTimer = setTimeout(() => {
    runPromptIndex(currentWindow).catch((err) => console.error('[PromptIndex] failed:', err))
  }, 6000)
}

async function stopBackgroundTasks() {
  console.log('[IPC] Stopping all background tasks...')
  clearAutoSyncTimer()
  if (promptIndexTimer) {
    clearTimeout(promptIndexTimer)
    promptIndexTimer = null
  }
  stopPromptIndex()
  // 実行中のサムネイル先読みを止める (次の 1 枚の前で抜ける)
  cancelWarmThumbnails()
  watcherService.stop()
  // 実行中のキューが終わるまで待ってから DB を切り替える
  await stopQueueAndWait()
  const { abortSync } = await import('./db')
  abortSync()
  // Wait a little for loops to yield
  await new Promise((resolve) => setTimeout(resolve, 100))
}

const ctx: IpcContext = {
  window: () => currentWindow,
  send: (channel, payload) => {
    if (!currentWindow || currentWindow.isDestroyed()) return
    currentWindow.webContents.send(channel, payload)
  },
  stopBackgroundTasks,
  schedulePromptIndex,
  checkAutoSync: (libPath, options) => checkAutoSync(libPath, options),
  clearAutoSyncTimer,
}

async function checkAutoSync(libPath: string, options: { skipSync?: boolean } = {}) {
  console.log(`[AutoSync] Checking for ${libPath}...`)
  try {
    const settings = await getSettings.get()
    // 最初のサムネイル要求はレンダラーの settings:get より先に来るので、ここで反映する
    setThumbnailQuality(settings.thumbnailQuality ?? 'fast')
    console.log(`[AutoSync] Settings: watchEnabled=${settings.watchEnabled}`)
    if (settings.watchEnabled) {
      console.log(`[AutoSync] Enabled for ${libPath}, starting sync and watch...`)
      const scheduleSync = () => {
        clearAutoSyncTimer()
        // 起動直後のUI描画・サムネイル読み込みと競合しないよう数秒遅延して開始
        setAutoSyncTimer(
          setTimeout(() => {
            console.log(`[AutoSync] Starting delayed sync for ${libPath}...`)
            syncLibrary
              .run(currentWindow)
              .then((res) => {
                console.log(
                  `[AutoSync] Background sync completed. Added: ${res.added}, Removed: ${res.removed}`
                )
                if (res.added > 0) processQueue(currentWindow)
                const changed = [...res.addedPaths, ...res.updatedPaths]
                if (changed.length > 0) {
                  void warmImportedThumbnails(changed).catch((err) => {
                    console.error('[AutoSync] Thumbnail warm failed:', err)
                  })
                }
              })
              .catch((err) => {
                console.error(`[AutoSync] Background sync failed:`, err)
              })
          }, 3000)
        )
      }

      if (!options.skipSync) {
        if (currentWindow.webContents.isLoading()) {
          console.log(`[AutoSync] Window loading, waiting for did-finish-load...`)
          currentWindow.webContents.once('did-finish-load', scheduleSync)
        } else {
          scheduleSync()
        }
      }
      watcherService.start(libPath)
    } else {
      console.log(`[AutoSync] Disabled.`)
      clearAutoSyncTimer()
      watcherService.stop()
    }
    schedulePromptIndex()
  } catch (e) {
    console.error('[AutoSync] Error checking auto sync:', e)
  }
}

export function setupIPC(win: BrowserWindow) {
  currentWindow = win
  watcherService.setMainWindow(currentWindow)

  // ハンドラ登録と DB 初期化は最初のウィンドウで 1 回だけ行う
  if (ipcHandlersRegistered) return
  ipcHandlersRegistered = true

  // Initialization: Try to migrate or open last library
  try {
    const migratedPath = dbManager.tryMigrateLegacy()
    if (migratedPath) {
      globalSettings.addRecentLibrary(migratedPath)
      dbManager.connect(migratedPath)
      checkAutoSync(migratedPath)
    } else {
      const lastLib = globalSettings.lastOpenLibrary
      if (lastLib) {
        try {
          dbManager.connect(lastLib)
          checkAutoSync(lastLib)
        } catch (e) {
          console.error(`Failed to connect to last library: ${lastLib}`, e)
          globalSettings.setLastOpenLibrary(null)
        }
      }
    }
  } catch (e) {
    console.error('Failed to initialize database connection', e)
  }

  registerLibraryHandlers(ctx)
  registerImageHandlers(ctx)
  registerTagHandlers()
  registerPromptHandlers(ctx)
  registerSettingsHandlers()
  registerAppHandlers()
}
