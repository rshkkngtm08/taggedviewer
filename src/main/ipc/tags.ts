import { ipcMain } from 'electron'
import type { TagFilter } from '../../shared/types'
import dbManager, {
  addTagsToImages,
  createTagGroup,
  deleteSmartFolder,
  deleteTagGroup,
  getAllTagGroups,
  getImagesByTagFilter,
  getSmartFolders,
  mergeTags,
  removeTagsFromImages,
  renameTag,
  saveSmartFolder,
  updateTagGroup,
} from '../db'

export function registerTagHandlers() {
  ipcMain.handle(
    'db:getImagesByTagFilter',
    async (
      _,
      filter: Partial<TagFilter>,
      limit?: number,
      offset?: number,
      sortBy?: string,
      order?: 'asc' | 'desc',
      seed?: number
    ) => {
      if (!dbManager.isOpen()) return { images: [], total: 0 }
      return await getImagesByTagFilter.get({ filter, limit, offset, sortBy, order, seed })
    }
  )

  ipcMain.handle('db:mergeTags', async (_, sourceId: number, targetId: number) => {
    if (!dbManager.isOpen()) return { merged: false, moved: 0 }
    return await mergeTags.run({ sourceId, targetId })
  })

  ipcMain.handle('db:renameTag', async (_, tagId: number, name: string) => {
    if (!dbManager.isOpen()) return { success: false, reason: 'missing' }
    return await renameTag.run({ tagId, name })
  })

  ipcMain.handle('db:addTagsToImages', async (_, imageIds: number[], tagNames: string[]) => {
    if (!dbManager.isOpen()) return 0
    return await addTagsToImages.run({ imageIds, tagNames })
  })

  ipcMain.handle('db:removeTagsFromImages', async (_, imageIds: number[], tagNames: string[]) => {
    if (!dbManager.isOpen()) return 0
    return await removeTagsFromImages.run({ imageIds, tagNames })
  })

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

  ipcMain.handle('db:getSmartFolders', async () => {
    if (!dbManager.isOpen()) return []
    return await getSmartFolders.get()
  })

  ipcMain.handle(
    'db:saveSmartFolder',
    async (_, pt: { name?: string; filter?: Partial<TagFilter> }) => {
      if (!dbManager.isOpen()) return []
      return await saveSmartFolder.run({ name: pt?.name ?? '', filter: pt?.filter ?? {} })
    }
  )

  ipcMain.handle('db:deleteSmartFolder', async (_, id: number) => {
    if (!dbManager.isOpen()) return []
    return await deleteSmartFolder.run(id)
  })
}
