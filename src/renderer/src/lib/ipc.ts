import type { Image, Settings, SmartFolder, Tag, TagFilter, TagGroup } from '../types'

// contextBridge で公開された ipcRenderer は型が緩いので、ここだけで吸収する
const invoke = <T>(channel: string, ...args: unknown[]): Promise<T> =>
  // @ts-ignore ElectronAPI の invoke は可変長引数
  window.electron.ipcRenderer.invoke(channel, ...args)

export const on = (channel: string, listener: (...args: any[]) => void) => {
  // @ts-ignore ElectronAPI の on
  window.electron.ipcRenderer.on(channel, listener)
}

export const removeAllListeners = (channel: string) => {
  // @ts-ignore ElectronAPI の removeAllListeners
  window.electron.ipcRenderer.removeAllListeners(channel)
}

export const startDrag = (filepath: string) => {
  // @ts-ignore ElectronAPI の send
  window.electron.ipcRenderer.send('ondragstart', filepath)
}

export const ipc = {
  app: {
    getVersion: () => invoke<string>('app:getVersion'),
    checkForUpdates: () => invoke<any>('app:checkForUpdates'),
    downloadUpdate: () => invoke<{ success: boolean; error?: string }>('app:downloadUpdate'),
    installUpdate: () => invoke<boolean>('app:installUpdate'),
  },
  settings: {
    get: () => invoke<Settings>('settings:get'),
    set: (settings: Partial<Settings>) => invoke<Settings>('settings:set', settings),
  },
  library: {
    /** パスを渡すとダイアログを出さずにそのフォルダをライブラリとして開く */
    open: (dirPath?: string) => invoke<string | null>('lib:open', dirPath),
    switch: (path: string) => invoke<boolean>('lib:switch', path),
    getRecent: () => invoke<string[]>('lib:getRecent'),
    current: () => invoke<string | null>('lib:current'),
    rescan: () => invoke<{ success: boolean }>('lib:rescan'),
    sync: () => invoke<{ added: number; removed: number }>('lib:sync'),
  },
  scan: {
    start: (dirPath?: string) => invoke<unknown>('scan:start', dirPath),
    resume: () => invoke<unknown>('scan:resume'),
  },
  db: {
    getImages: (limit: number, offset: number, sortBy: string, order: string, seed?: number) =>
      invoke<{ images: Image[]; total: number }>(
        'db:getImages',
        limit,
        offset,
        sortBy,
        order,
        seed
      ),
    getImageCount: () => invoke<number>('db:getImageCount'),
    getTags: () => invoke<Tag[]>('db:getTags'),
    getImagesByTags: (
      tagNames: string[],
      limit: number,
      offset: number,
      sortBy: string,
      order: string,
      seed?: number
    ) =>
      invoke<{ images: Image[]; total: number }>(
        'db:getImagesByTags',
        tagNames,
        limit,
        offset,
        sortBy,
        order,
        seed
      ),
    getImagesByTagFilter: (
      filter: TagFilter,
      limit: number,
      offset: number,
      sortBy: string,
      order: string,
      seed?: number
    ) =>
      invoke<{ images: Image[]; total: number }>(
        'db:getImagesByTagFilter',
        filter,
        limit,
        offset,
        sortBy,
        order,
        seed
      ),
    searchImagesByPrompt: (
      query: string,
      limit: number,
      offset: number,
      sortBy: string,
      order: string,
      filter: TagFilter,
      seed?: number
    ) =>
      invoke<{ images: Image[]; total: number }>(
        'db:searchImagesByPrompt',
        query,
        limit,
        offset,
        sortBy,
        order,
        filter,
        seed
      ),
    mergeTags: (sourceId: number, targetId: number) =>
      invoke<{ merged: boolean; moved: number }>('db:mergeTags', sourceId, targetId),
    renameTag: (tagId: number, name: string) =>
      invoke<{ success: boolean; reason?: 'invalid' | 'missing' | 'duplicate' }>(
        'db:renameTag',
        tagId,
        name
      ),
    getTagsForImage: (imageId: number) => invoke<Tag[]>('db:getTagsForImage', imageId),
    toggleFavoriteTag: (id: number) => invoke<Tag>('db:toggleFavoriteTag', id),
    toggleHiddenTag: (id: number) => invoke<Tag>('db:toggleHiddenTag', id),
    clear: () => invoke<boolean>('db:clear'),
    createTagGroup: (name: string, tagIds: number[]) =>
      invoke<TagGroup[]>('db:createTagGroup', { name, tagIds }),
    updateTagGroup: (id: number, name: string, tagIds: number[]) =>
      invoke<TagGroup[]>('db:updateTagGroup', { id, name, tagIds }),
    deleteTagGroup: (id: number) => invoke<TagGroup[]>('db:deleteTagGroup', { id }),
    getTagGroups: () => invoke<TagGroup[]>('db:getTagGroups'),
    getSmartFolders: () => invoke<SmartFolder[]>('db:getSmartFolders'),
    saveSmartFolder: (name: string, filter: TagFilter) =>
      invoke<SmartFolder[]>('db:saveSmartFolder', { name, filter }),
    deleteSmartFolder: (id: number) => invoke<SmartFolder[]>('db:deleteSmartFolder', id),
    addTagsToImages: (imageIds: number[], tagNames: string[]) =>
      invoke<number>('db:addTagsToImages', imageIds, tagNames),
    removeTagsFromImages: (imageIds: number[], tagNames: string[]) =>
      invoke<number>('db:removeTagsFromImages', imageIds, tagNames),
  },
  images: {
    /** 選択した画像を未タグに戻してタグ付けキューへ戻す */
    retag: (imageIds: number[]) => invoke<number>('images:retag', imageIds),
    /** 選択した画像をフォルダへコピー / 移動する */
    fileOperation: (imageIds: number[], targetDir: string, mode: 'copy' | 'move') =>
      invoke<{
        copied: number
        moved: number
        failed: number
        canceled: boolean
        movedFrom: string[]
        errors: string[]
      }>('images:fileOperation', { imageIds, targetDir, mode }),
    cancelFileOperation: () => invoke<boolean>('images:cancelFileOperation'),
  },
  dialog: {
    openDirectory: () => invoke<string | null>('dialog:openDirectory'),
  },
  shell: {
    showItemInFolder: (filepath: string) => invoke<boolean>('shell:showItemInFolder', filepath),
  },
  image: {
    getMetadata: (filepath: string) => invoke<any>('image:getMetadata', filepath),
  },
  prompt: {
    index: () => invoke<{ indexed: number; failed: number; stopped: boolean }>('prompt:index'),
    getForImage: (imageId: number) =>
      invoke<{ prompt: string; negative: string; model: string; seed: string } | null>(
        'prompt:getForImage',
        imageId
      ),
  },
  thumbs: {
    /** 表示範囲の先を温める。登録済みのパスだけが処理される */
    prefetch: (filepaths: string[]) =>
      invoke<{ generated: number; skipped: number; failed: number; stopped: boolean }>(
        'thumbs:prefetch',
        filepaths
      ),
  },
  startDrag,
}
