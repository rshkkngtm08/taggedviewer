import { ipcMain } from 'electron'
import type { TagFilter } from '../../shared/types'
import dbManager, { filterRegisteredPaths, getPromptForImage, searchImagesByPrompt } from '../db'
import { runPromptIndex } from '../prompt-index-runner'
import { warmThumbnailFiles } from '../thumbnail-pipeline'
import type { IpcContext } from './context'

export function registerPromptHandlers(ctx: IpcContext) {
  // 表示範囲の先を温める。登録済みのパスだけを受け付ける
  ipcMain.handle('thumbs:prefetch', async (_, filePaths: unknown) => {
    if (!dbManager.isOpen() || !Array.isArray(filePaths)) {
      return { generated: 0, skipped: 0, failed: 0, stopped: true }
    }
    const requested = filePaths.filter((path): path is string => typeof path === 'string')
    const allowed = await filterRegisteredPaths.run(requested)
    return await warmThumbnailFiles(allowed)
  })

  ipcMain.handle(
    'db:searchImagesByPrompt',
    async (
      _,
      query: string,
      limit?: number,
      offset?: number,
      sortBy?: string,
      order?: 'asc' | 'desc',
      filter?: Partial<TagFilter>,
      seed?: number
    ) => {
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
    return await runPromptIndex(ctx.window())
  })
}
