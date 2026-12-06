import { dialog, ipcMain } from 'electron'
import { readFile, writeFile } from 'fs/promises'
import { join } from 'path'
import type { TagExportResult, TagFilter, TagImportResultIpc } from '../../shared/types'
import dbManager, {
  addTagsToImages,
  createTagGroup,
  deleteSmartFolder,
  deleteTagGroup,
  exportTagBackup,
  getAllTagGroups,
  getImagesByTagFilter,
  getSmartFolders,
  importTagBackup,
  mergeTags,
  removeTagsFromImages,
  renameTag,
  saveSmartFolder,
  updateTagGroup,
} from '../db'
import { parseTagBackup, serializeTagBackup } from '../tag-backup'

const BACKUP_FILTERS = [{ name: 'JSON', extensions: ['json'] }]

const defaultBackupPath = () =>
  join(
    dbManager.getCurrentLibraryPath() ?? '',
    `taggedviewer-tags-${new Date().toISOString().slice(0, 10)}.json`
  )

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

  ipcMain.handle('db:exportTags', async (): Promise<TagExportResult> => {
    if (!dbManager.isOpen()) return { success: false, reason: 'no-library' }

    const { canceled, filePath } = await dialog.showSaveDialog({
      defaultPath: defaultBackupPath(),
      filters: BACKUP_FILTERS,
    })
    if (canceled || !filePath) return { success: false, canceled: true }

    try {
      const data = await exportTagBackup.all()
      const libraryPath = dbManager.getCurrentLibraryPath() ?? ''
      await writeFile(
        filePath,
        serializeTagBackup({
          exportedAt: new Date().toISOString(),
          libraryPath,
          tags: data.tags,
          images: data.images,
        }),
        'utf-8'
      )
      return {
        success: true,
        filePath,
        tags: data.tags.length,
        images: data.images.length,
        links: data.images.reduce((sum, image) => sum + image.tags.length, 0),
      }
    } catch (err) {
      console.error('[Backup] Failed to export tags:', err)
      return { success: false, reason: 'error' }
    }
  })

  ipcMain.handle('db:importTags', async (): Promise<TagImportResultIpc> => {
    if (!dbManager.isOpen()) return { success: false, reason: 'no-library' }

    const { canceled, filePaths } = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: BACKUP_FILTERS,
    })
    if (canceled || filePaths.length === 0) return { success: false, canceled: true }

    try {
      const text = await readFile(filePaths[0], 'utf-8')
      const data = parseTagBackup(JSON.parse(text))
      if (!data) return { success: false, reason: 'invalid' }
      const result = await importTagBackup.run(data)
      return { success: true, ...result }
    } catch (err) {
      console.error('[Backup] Failed to import tags:', err)
      return { success: false, reason: 'error' }
    }
  })
}
