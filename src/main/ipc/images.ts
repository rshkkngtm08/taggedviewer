import { ipcMain } from 'electron'
import dbManager, {
  clearDatabase,
  deleteImagesBulkByPaths,
  getAllTags,
  getImageCount,
  getImagePathsByIds,
  getImagesPage,
  getTagsForImage,
  resetProcessedImages,
  toggleFavoriteTag,
  toggleHiddenTag,
} from '../db'
import { processQueue } from '../services/QueueService'
import { operateOnFiles } from '../file-ops'
import type { IpcContext } from './context'

export function registerImageHandlers(ctx: IpcContext) {
  let fileOperationCanceled = false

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
    return await getImageCount.get()
  })

  ipcMain.handle('db:getTags', async () => {
    if (!dbManager.isOpen()) return []
    return await getAllTags.all()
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

  ipcMain.handle('images:retag', async (_, imageIds: number[]) => {
    if (!dbManager.isOpen()) return 0
    const count = await resetProcessedImages.run(imageIds)
    // 未タグに戻した分をキューへ流す (タグは消さずに上書きする)
    processQueue(ctx.window())
    return count
  })

  ipcMain.handle('db:clear', async () => {
    if (!dbManager.isOpen()) return false
    console.log('[IPC] Database clear requested. Stopping background tasks...')

    // 1. Stop components
    await ctx.stopBackgroundTasks()

    // 2. Clear database
    await clearDatabase.run()

    // 4. Notify UI to reset progress states
    ctx.send('scan:complete')

    console.log('[IPC] Database cleared.')
    return true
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
        ctx.send('files:progress', { current, total, mode })
      }
      sendProgress(0, paths.length)

      const outcome = await operateOnFiles(paths, pt.targetDir, mode, {
        onProgress: (current, total) => {
          const now = Date.now()
          if (now - lastProgressAt < 100) return
          lastProgressAt = now
          sendProgress(current, total)
        },
        shouldStop: () => fileOperationCanceled || ctx.window().isDestroyed(),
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
}
