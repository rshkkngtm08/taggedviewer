import { ipcMain, dialog, BrowserWindow, shell, app, nativeImage, net } from 'electron'
import { autoUpdater } from 'electron-updater'

function isVersionNewer(current: string, latest: string): boolean {
  if (!current || !latest) return false
  const cParts = current.replace(/^v/, '').split('.').map(Number)
  const lParts = latest.replace(/^v/, '').split('.').map(Number)
  for (let i = 0; i < Math.max(cParts.length, lParts.length); i++) {
    const cVal = cParts[i] || 0
    const lVal = lParts[i] || 0
    if (lVal > cVal) return true
    if (lVal < cVal) return false
  }
  return false
}
import { scanDirectory } from './scanner'
import dbManager, {
  addFilesInBatches,
  getSyncToken,
  getImagesPage,
  getAllTags,
  clearDatabase,
  resetProcessed,
  toggleHiddenTag,
  toggleFavoriteTag,
  getTagsForImage,
  getImagePathsByIds,
  deleteImagesBulkByPaths,
  getSettings,
  updateSettings,
  deleteTagGroup,
  getAllTagGroups,
  syncLibrary,
  filterRegisteredPaths,
  searchImagesByPrompt,
  getPromptForImage,
  addTagsToImages,
  removeTagsFromImages,
  resetProcessedImages,
  backfillFileDates,
  createTagGroup,
  updateTagGroup,
} from './db'
import { processQueue, setTargetThreads, stopQueueAndWait } from './services/QueueService'
import { setThumbnailQuality } from './thumbnail-os'
import { warmThumbnailFiles } from './thumbnail-pipeline'
import { operateOnFiles } from './file-ops'
import { runPromptIndex, stopPromptIndex } from './prompt-index-runner'
import { globalSettings } from './GlobalSettings'
import { isAllowedMediaPath } from './media-allow'
import { watcherService } from './services/WatcherService'

let fileOperationCanceled = false
let autoSyncTimer: NodeJS.Timeout | null = null
let promptIndexTimer: NodeJS.Timeout | null = null
let currentWindow: BrowserWindow
let ipcHandlersRegistered = false

// ドラッグ中に元画像を読み込まないよう固定の小さなアイコンを使う
const DRAG_ICON = nativeImage.createFromDataURL(
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAHUlEQVR4nGNITvv4nxLMMGrA/9Ew+DgaBmnDIgwA72q5HynWD28AAAAASUVORK5CYII='
)

/** プロンプト索引は起動直後の描画と競合しないよう遅らせて始める */
function schedulePromptIndex() {
  if (promptIndexTimer) clearTimeout(promptIndexTimer)
  promptIndexTimer = setTimeout(() => {
    runPromptIndex(currentWindow).catch((err) => console.error('[PromptIndex] failed:', err))
  }, 6000)
}

async function stopBackgroundTasks() {
  console.log('[IPC] Stopping all background tasks...')
  if (autoSyncTimer) {
    clearTimeout(autoSyncTimer)
    autoSyncTimer = null
  }
  if (promptIndexTimer) {
    clearTimeout(promptIndexTimer)
    promptIndexTimer = null
  }
  stopPromptIndex()
  watcherService.stop()
  // 実行中のキューが終わるまで待ってから DB を切り替える
  await stopQueueAndWait()
  const { abortSync } = await import('./db')
  abortSync()
  // Wait a little for loops to yield
  await new Promise((resolve) => setTimeout(resolve, 100))
}

export function setupIPC(win: BrowserWindow) {
  currentWindow = win
  watcherService.setMainWindow(currentWindow)

  // ハンドラ登録と DB 初期化は最初のウィンドウで 1 回だけ行う
  if (ipcHandlersRegistered) return
  ipcHandlersRegistered = true

  // Initialization: Try to migrate or open last library

  const checkAutoSync = async (libPath: string, options: { skipSync?: boolean } = {}) => {
    console.log(`[AutoSync] Checking for ${libPath}...`)
    try {
      const settings = await getSettings.get()
      // 最初のサムネイル要求はレンダラーの settings:get より先に来るので、ここで反映する
      setThumbnailQuality(settings.thumbnailQuality ?? 'fast')
      console.log(`[AutoSync] Settings: watchEnabled=${settings.watchEnabled}`)
      if (settings.watchEnabled) {
        console.log(`[AutoSync] Enabled for ${libPath}, starting sync and watch...`)
        const scheduleSync = () => {
          if (autoSyncTimer) clearTimeout(autoSyncTimer)
          // 起動直後のUI描画・サムネイル読み込みと競合しないよう数秒遅延して開始
          autoSyncTimer = setTimeout(() => {
            console.log(`[AutoSync] Starting delayed sync for ${libPath}...`)
            syncLibrary
              .run(currentWindow)
              .then((res) => {
                console.log(
                  `[AutoSync] Background sync completed. Added: ${res.added}, Removed: ${res.removed}`
                )
                if (res.added > 0) processQueue(currentWindow)
              })
              .catch((err) => {
                console.error(`[AutoSync] Background sync failed:`, err)
              })
          }, 3000)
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
        if (autoSyncTimer) {
          clearTimeout(autoSyncTimer)
          autoSyncTimer = null
        }
        watcherService.stop()
      }
      schedulePromptIndex()
    } catch (e) {
      console.error('[AutoSync] Error checking auto sync:', e)
    }
  }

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

  // --- Library Management IPC ---

  ipcMain.handle('lib:open', async (_, dirPath?: string) => {
    let libPath = dirPath
    if (!libPath) {
      const { canceled, filePaths } = await dialog.showOpenDialog(currentWindow, {
        properties: ['openDirectory'],
      })
      if (canceled || filePaths.length === 0) return null
      libPath = filePaths[0]
    }

    try {
      await stopBackgroundTasks()
      dbManager.connect(libPath)
      globalSettings.addRecentLibrary(libPath)
      // 初回は DB が空か古いので、リロード後の一覧が空にならないよう 1 回だけスキャンする
      checkAutoSync(libPath, { skipSync: true })
      currentWindow.webContents.once('did-finish-load', () => {
        syncLibrary
          .run(currentWindow)
          .then((res) => {
            if (res.added > 0) processQueue(currentWindow)
          })
          .catch((err) => console.error('[IPC] Initial sync failed:', err))
      })
      // Reload UI to refresh everything
      currentWindow.reload()
      return libPath
    } catch (e) {
      console.error('Failed to open library', e)
      return null
    }
  })

  ipcMain.handle('lib:switch', async (_, libPath: string) => {
    try {
      await stopBackgroundTasks()
      dbManager.connect(libPath)
      globalSettings.addRecentLibrary(libPath)
      checkAutoSync(libPath)
      currentWindow.reload()
      return true
    } catch (e) {
      console.error('Failed to switch library', e)
      return false
    }
  })

  ipcMain.handle('lib:getRecent', async () => {
    return globalSettings.recentLibraries
  })

  ipcMain.handle('lib:current', async () => {
    return dbManager.getCurrentLibraryPath()
  })

  // --- Existing handlers (wrapped safely) ---

  // We need to special case handlers that don't need DB or are "safe"

  ipcMain.handle('db:resetProcessed', async () => {
    if (!dbManager.isOpen()) return false
    await resetProcessed.run()
    return true
  })

  ipcMain.handle('dialog:openDirectory', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(currentWindow, {
      properties: ['openDirectory'],
    })
    if (canceled) return null
    return filePaths[0]
  })

  ipcMain.handle('scan:start', async (_, dirPath?: string) => {
    const target = dirPath || dbManager.getCurrentLibraryPath()
    if (!target) throw new Error('No library open')

    console.log(`Starting scan for ${target}`)
    // ライブラリ切替の abort を引き継がないよう、走査の前にトークンを控える
    const token = getSyncToken()
    const files = await scanDirectory(target)

    if (!dbManager.isOpen()) throw new Error('No library open')

    await addFilesInBatches(files, {
      token,
      onProgress: (current, total) => {
        if (!currentWindow.isDestroyed()) {
          currentWindow.webContents.send('scan:progress', { total, current })
        }
      },
      shouldAbort: () => currentWindow.isDestroyed(),
    })

    schedulePromptIndex()
    return await processQueue(currentWindow)
  })

  ipcMain.handle('scan:resume', async () => {
    return await processQueue(currentWindow)
  })

  ipcMain.handle(
    'db:getImages',
    async (
      _,
      limit?: number,
      offset?: number,
      sortBy?: string,
      order?: 'asc' | 'desc',
      seed?: number
    ) => {
      if (!dbManager.isOpen()) return { images: [], total: 0 }
      return await getImagesPage.all(limit, offset, sortBy, order, seed)
    }
  )

  ipcMain.handle('db:getImageCount', async () => {
    if (!dbManager.isOpen()) return 0
    const { getImageCount } = await import('./db')
    return await getImageCount.get()
  })

  ipcMain.handle('db:getTags', async () => {
    if (!dbManager.isOpen()) return []
    return await getAllTags.all()
  })

  ipcMain.handle(
    'db:getImagesByTags',
    async (
      _,
      tagNames: string[],
      limit?: number,
      offset?: number,
      sortBy?: string,
      order?: 'asc' | 'desc',
      seed?: number
    ) => {
      if (!dbManager.isOpen()) return []
      const { getImagesByTags } = await import('./db')
      return await getImagesByTags.get({ tagNames, limit, offset, sortBy, order, seed })
    }
  )

  // 表示範囲の先を温める。登録済みのパスだけを受け付ける
  ipcMain.handle('thumbs:prefetch', async (_, filePaths: unknown) => {
    if (!dbManager.isOpen() || !Array.isArray(filePaths)) {
      return { generated: 0, skipped: 0, failed: 0, stopped: true }
    }
    const requested = filePaths.filter((path): path is string => typeof path === 'string')
    const allowed = await filterRegisteredPaths.run(requested)
    return await warmThumbnailFiles(allowed)
  })

  // --- プロンプト検索 ---

  ipcMain.handle(
    'db:searchImagesByPrompt',
    async (_, query: string, limit, offset, sortBy, order, filter?, seed?: number) => {
      if (!dbManager.isOpen()) return { images: [], total: 0 }
      return await searchImagesByPrompt.get({
        query,
        filter,
        limit,
        offset,
        sortBy,
        order,
        seed,
      })
    }
  )

  ipcMain.handle('prompt:getForImage', async (_, imageId: number) => {
    if (!dbManager.isOpen()) return null
    return await getPromptForImage.get(imageId)
  })

  ipcMain.handle('prompt:index', async () => {
    if (!dbManager.isOpen()) return { indexed: 0, failed: 0, stopped: true }
    return await runPromptIndex(currentWindow)
  })

  // --- 複数選択の一括操作 ---

  ipcMain.handle('db:addTagsToImages', async (_, imageIds: number[], tagNames: string[]) => {
    if (!dbManager.isOpen()) return 0
    return await addTagsToImages.run({ imageIds, tagNames })
  })

  ipcMain.handle('db:removeTagsFromImages', async (_, imageIds: number[], tagNames: string[]) => {
    if (!dbManager.isOpen()) return 0
    return await removeTagsFromImages.run({ imageIds, tagNames })
  })

  ipcMain.handle(
    'images:fileOperation',
    async (_, pt: { imageIds?: number[]; targetDir?: string; mode?: 'copy' | 'move' }) => {
      const empty = {
        copied: 0,
        moved: 0,
        failed: 0,
        canceled: false,
        movedFrom: [] as string[],
        errors: [] as string[],
      }
      if (!dbManager.isOpen() || !pt?.targetDir || !Array.isArray(pt.imageIds)) return empty

      const mode = pt.mode === 'move' ? 'move' : 'copy'
      const paths = await getImagePathsByIds.get(pt.imageIds)
      if (paths.length === 0) return empty

      fileOperationCanceled = false
      let lastProgressAt = 0
      const sendProgress = (current: number, total: number) => {
        if (currentWindow.isDestroyed()) return
        currentWindow.webContents.send('files:progress', { current, total, mode })
      }
      sendProgress(0, paths.length)

      const outcome = await operateOnFiles(paths, pt.targetDir, mode, {
        onProgress: (current, total) => {
          const now = Date.now()
          if (now - lastProgressAt < 100) return
          lastProgressAt = now
          sendProgress(current, total)
        },
        shouldStop: () => fileOperationCanceled || currentWindow.isDestroyed(),
      })
      sendProgress(paths.length, paths.length)

      // 移動した画像はライブラリの外へ出るので、DB からも外す
      if (mode === 'move' && outcome.movedFrom.length > 0) {
        await deleteImagesBulkByPaths.run(outcome.movedFrom)
      }
      return outcome
    }
  )

  ipcMain.handle('images:cancelFileOperation', async () => {
    fileOperationCanceled = true
    return true
  })

  ipcMain.handle('images:retag', async (_, imageIds: number[]) => {
    if (!dbManager.isOpen()) return 0
    const count = await resetProcessedImages.run(imageIds)
    // 未タグに戻した分をキューへ流す (タグは消さずに上書きする)
    processQueue(currentWindow)
    return count
  })

  ipcMain.handle('db:clear', async () => {
    if (!dbManager.isOpen()) return false
    console.log('[IPC] Database clear requested. Stopping background tasks...')

    // 1. Stop components
    await stopBackgroundTasks()

    // 2. Clear database
    await clearDatabase.run()

    // 4. Notify UI to reset progress states
    if (currentWindow && !currentWindow.isDestroyed()) {
      currentWindow.webContents.send('scan:complete')
    }

    console.log('[IPC] Database cleared.')
    return true
  })

  ipcMain.handle('db:toggleHiddenTag', async (_, id: number) => {
    return await toggleHiddenTag.run({ id })
  })

  ipcMain.handle('db:toggleFavoriteTag', async (_, id: number) => {
    return await toggleFavoriteTag.run({ id })
  })

  ipcMain.handle('db:getTagsForImage', async (_, imageId: number) => {
    return await getTagsForImage.get({ imageId })
  })

  ipcMain.handle(
    'db:getImagesByTagFilter',
    async (
      _,
      filter,
      limit?: number,
      offset?: number,
      sortBy?: string,
      order?: 'asc' | 'desc',
      seed?: number
    ) => {
      if (!dbManager.isOpen()) return { images: [], total: 0 }
      const { getImagesByTagFilter } = await import('./db')
      return await getImagesByTagFilter.get({ filter, limit, offset, sortBy, order, seed })
    }
  )

  ipcMain.handle('db:mergeTags', async (_, sourceId: number, targetId: number) => {
    if (!dbManager.isOpen()) return { merged: false, moved: 0 }
    const { mergeTags } = await import('./db')
    return await mergeTags.run({ sourceId, targetId })
  })

  ipcMain.handle('db:renameTag', async (_, tagId: number, name: string) => {
    if (!dbManager.isOpen()) return { success: false, reason: 'missing' }
    const { renameTag } = await import('./db')
    return await renameTag.run({ tagId, name })
  })

  ipcMain.handle('db:getSmartFolders', async () => {
    if (!dbManager.isOpen()) return []
    const { getSmartFolders } = await import('./db')
    return await getSmartFolders.get()
  })

  ipcMain.handle('db:saveSmartFolder', async (_, pt: { name: string; filter: any }) => {
    if (!dbManager.isOpen()) return []
    const { saveSmartFolder } = await import('./db')
    return await saveSmartFolder.run({ name: pt?.name ?? '', filter: pt?.filter ?? {} })
  })

  ipcMain.handle('db:deleteSmartFolder', async (_, id: number) => {
    if (!dbManager.isOpen()) return []
    const { deleteSmartFolder } = await import('./db')
    return await deleteSmartFolder.run(id)
  })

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

  ipcMain.handle('settings:set', async (_, settings: any) => {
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
        if (autoSyncTimer) {
          clearTimeout(autoSyncTimer)
          autoSyncTimer = null
        }
        watcherService.stop()
      }
    }

    return newSettings
  })

  ipcMain.handle('lib:rescan', async () => {
    if (!dbManager.isOpen()) return { success: false }
    const res = await syncLibrary.run(currentWindow)
    await resetProcessed.run()
    processQueue(currentWindow)
    schedulePromptIndex()
    return { success: true, removedCount: res.removed, addedCount: res.added }
  })

  ipcMain.handle('lib:sync', async (_, options?: { skipScan?: boolean; skipCleanup?: boolean }) => {
    if (!dbManager.isOpen()) return { added: 0, removed: 0 }
    const res = await syncLibrary.run(currentWindow, options)
    if (res.added > 0) {
      processQueue(currentWindow)
      schedulePromptIndex()
    }
    return res
  })

  ipcMain.handle('lib:cleanup', async () => {
    if (!dbManager.isOpen()) return { added: 0, removed: 0 }
    return await syncLibrary.run(currentWindow, { skipScan: true, skipCleanup: false })
  })

  ipcMain.handle('app:getVersion', () => {
    return app.getVersion()
  })

  ipcMain.handle('app:checkForUpdates', async () => {
    try {
      const currentVersion = app.getVersion()
      if (app.isPackaged) {
        const updateCheck = await autoUpdater.checkForUpdatesAndNotify()
        if (updateCheck && updateCheck.updateInfo) {
          const latestVersion = updateCheck.updateInfo.version
          const isNewer = isVersionNewer(currentVersion, latestVersion)
          return {
            available: isNewer,
            version: latestVersion,
            releaseNotes:
              typeof updateCheck.updateInfo.releaseNotes === 'string'
                ? updateCheck.updateInfo.releaseNotes
                : undefined,
            releaseDate: updateCheck.updateInfo.releaseDate,
            htmlUrl: 'https://github.com/rshkkngtm08/taggedviewer/releases',
          }
        }
      }

      // Fallback or dev mode: fetch via GitHub REST API
      const response = await net.fetch(
        'https://api.github.com/repos/rshkkngtm08/taggedviewer/releases/latest',
        {
          headers: { 'User-Agent': 'TaggedViewer-App' },
        }
      )
      if (!response.ok) {
        return { available: false }
      }
      const data = (await response.json()) as {
        tag_name: string
        name: string
        body: string
        html_url: string
        published_at: string
      }
      const latestVersion = data.tag_name ? data.tag_name.replace(/^v/, '') : ''

      const isNewer = isVersionNewer(currentVersion, latestVersion)
      return {
        available: isNewer,
        version: latestVersion,
        releaseName: data.name,
        releaseNotes: data.body,
        releaseDate: data.published_at,
        htmlUrl: data.html_url,
      }
    } catch (error) {
      console.error('[IPC] Check for updates error:', error)
      return { available: false, error: String(error) }
    }
  })

  ipcMain.handle('app:downloadUpdate', async () => {
    if (!app.isPackaged)
      return { success: false, error: 'Updates are only available in packaged builds' }
    try {
      await autoUpdater.downloadUpdate()
      return { success: true }
    } catch (error) {
      console.error('[IPC] Download update error:', error)
      return { success: false, error: String(error) }
    }
  })

  ipcMain.handle('app:installUpdate', () => {
    // ダウンロード済みの更新を適用して再起動する
    autoUpdater.quitAndInstall()
    return true
  })

  ipcMain.handle('db:maintenance:fixDates', async () => {
    if (!dbManager.isOpen()) return { count: 0 }
    console.log('[IPC] Starting date backfill...')
    const result = await backfillFileDates.run()
    console.log(`[IPC] Date backfill completed: ${result.count} updated.`)
    return result
  })

  // Tag Groups
  ipcMain.handle(
    'db:createTagGroup',
    async (_, { name, tagIds }: { name: string; tagIds: number[] }) => {
      return await createTagGroup.run({ name, tagIds })
    }
  )

  ipcMain.handle(
    'db:updateTagGroup',
    async (_, { id, name, tagIds }: { id: number; name: string; tagIds: number[] }) => {
      return await updateTagGroup.run({ id, name, tagIds })
    }
  )

  ipcMain.handle('db:deleteTagGroup', async (_, { id }: { id: number }) => {
    return await deleteTagGroup.run({ id })
  })

  ipcMain.handle('db:getTagGroups', async () => {
    if (!dbManager.isOpen()) return []
    return await getAllTagGroups.get()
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
    const { getImageMetadata } = await import('./services/MetadataService')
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
