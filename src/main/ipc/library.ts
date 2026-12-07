import { ipcMain, dialog } from 'electron'
import dbManager, { addFilesInBatches, getSyncToken, resetProcessed, syncLibrary } from '../db'
import { processQueue } from '../services/QueueService'
import { warmImportedThumbnails } from '../thumbnail-pipeline'
import { scanDirectory } from '../scanner'
import { resolveScanTarget } from '../scan-target'
import { globalSettings } from '../GlobalSettings'
import type { IpcContext } from './context'

export function registerLibraryHandlers(ctx: IpcContext) {
  ipcMain.handle('lib:open', async (_, dirPath?: string) => {
    let libPath = dirPath
    if (!libPath) {
      const { canceled, filePaths } = await dialog.showOpenDialog(ctx.window(), {
        properties: ['openDirectory'],
      })
      if (canceled || filePaths.length === 0) return null
      libPath = filePaths[0]
    }

    try {
      await ctx.stopBackgroundTasks()
      dbManager.connect(libPath)
      globalSettings.addRecentLibrary(libPath)
      // 初回は DB が空か古いので、リロード後の一覧が空にならないよう 1 回だけスキャンする
      ctx.checkAutoSync(libPath, { skipSync: true })
      const win = ctx.window()
      win.webContents.once('did-finish-load', () => {
        syncLibrary
          .run(win)
          .then((res) => {
            if (res.added > 0) processQueue(win)
            warmImportedPaths(res)
          })
          .catch((err) => console.error('[IPC] Initial sync failed:', err))
      })
      // Reload UI to refresh everything
      win.reload()
      return libPath
    } catch (e) {
      console.error('Failed to open library', e)
      return null
    }
  })

  ipcMain.handle('lib:current', async () => {
    return dbManager.getCurrentLibraryPath()
  })

  ipcMain.handle('dialog:openDirectory', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(ctx.window(), {
      properties: ['openDirectory'],
    })
    if (canceled) return null
    return filePaths[0]
  })

  ipcMain.handle('scan:start', async (_, dirPath?: unknown) => {
    // レンダラーから来たパスは、開いているライブラリの内側だけを受け付ける
    const target = resolveScanTarget(dirPath, dbManager.getCurrentLibraryPath())

    console.log(`Starting scan for ${target}`)
    // ライブラリ切替の abort を引き継がないよう、走査の前にトークンを控える
    const token = getSyncToken()
    const files = await scanDirectory(target)

    if (!dbManager.isOpen()) throw new Error('No library open')

    const added = await addFilesInBatches(files, {
      token,
      onProgress: (current, total) => {
        const win = ctx.window()
        if (!win.isDestroyed()) {
          win.webContents.send('scan:progress', { total, current })
        }
      },
      shouldAbort: () => ctx.window().isDestroyed(),
    })

    // タグ付けを待たせず、登録した画像のサムネイルを先読みする (失敗しても登録は成功)
    warmImportedPaths(added)
    ctx.schedulePromptIndex()
    return await processQueue(ctx.window())
  })

  ipcMain.handle('scan:resume', async () => {
    return await processQueue(ctx.window())
  })

  ipcMain.handle('lib:rescan', async () => {
    if (!dbManager.isOpen()) return { success: false }
    const res = await syncLibrary.run(ctx.window())
    await resetProcessed.run()
    processQueue(ctx.window())
    ctx.schedulePromptIndex()
    return { success: true, removedCount: res.removed, addedCount: res.added }
  })

  ipcMain.handle('lib:sync', async (_, options?: { skipScan?: boolean; skipCleanup?: boolean }) => {
    if (!dbManager.isOpen()) return { added: 0, removed: 0, addedPaths: [], updatedPaths: [] }
    const res = await syncLibrary.run(ctx.window(), options)
    if (res.added > 0) {
      processQueue(ctx.window())
      ctx.schedulePromptIndex()
    }
    warmImportedPaths(res)
    return res
  })
}

/** 新規・更新された画像のサムネイルを裏で先読みする (await しない) */
function warmImportedPaths(res: { addedPaths: string[]; updatedPaths: string[] }) {
  const paths = [...res.addedPaths, ...res.updatedPaths]
  if (paths.length === 0) return
  void warmImportedThumbnails(paths).catch((err) => {
    console.error('[IPC] Thumbnail warm failed:', err)
  })
}
