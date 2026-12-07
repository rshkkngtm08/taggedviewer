import { existsSync } from 'fs'
import { sep } from 'path'
import { scanDirectory, type ScannedFile } from '../scanner'
import { dbManager } from './connection'
import { deleteImagesBulkByPaths, getImagesInPathScope, insertImagesBulk } from './queries'

// 実行ごとのトークン。abortSync() で値を進めるので、中断フラグを戻す必要がない
let syncToken = 0

export const abortSync = () => {
  syncToken++
  console.log('[DB] Library sync abortion requested.')
}

/** 実行開始時に控えるトークン。実行中に値が変わったら中断とみなす */
export const getSyncToken = () => syncToken

/**
 * 進捗を知らせるのに必要なウィンドウの口だけ。テスト・ベンチの偽物も渡せる。
 */
type SyncWindow = {
  isDestroyed(): boolean
  webContents: { send(channel: string, ...args: unknown[]): void }
}

export interface AddFilesResult {
  added: number
  /** 新規に登録した画像のパス (サムネイルの先読みに使う) */
  addedPaths: string[]
  /** mtime が変わって登録し直した画像のパス (タグ・サムネイルを作り直す) */
  updatedPaths: string[]
}

/**
 * スキャン結果を 500 件ずつ DB へ登録する。
 * `scan:start` と `syncLibrary` の共通処理。
 */
export async function addFilesInBatches(
  files: ScannedFile[],
  options: {
    onProgress?: (current: number, total: number) => void
    shouldAbort?: () => boolean
    /** 実行開始時に控えたトークン。省略すると中断を見ない */
    token?: number
  } = {}
): Promise<AddFilesResult> {
  const { onProgress, shouldAbort, token } = options
  const BATCH_SIZE = 500
  let added = 0
  const addedPaths: string[] = []
  const updatedPaths: string[] = []
  const aborted = () => (token !== undefined && token !== syncToken) || shouldAbort?.()

  for (let i = 0; i < files.length; i += BATCH_SIZE) {
    if (aborted()) break

    const batch = files.slice(i, i + BATCH_SIZE)
    const filepaths = batch.map((f) => f.path)
    const mtimes: Record<string, string> = {}
    for (const file of batch) {
      mtimes[file.path] = file.mtime.toISOString()
    }

    const results = await insertImagesBulk.run(filepaths, mtimes)
    for (const result of results) {
      if (result.inserted) {
        added++
        addedPaths.push(result.filepath)
      } else if (result.updated) {
        updatedPaths.push(result.filepath)
      }
    }

    onProgress?.(Math.min(i + batch.length, files.length), files.length)
    await new Promise((resolve) => setImmediate(resolve))
  }

  return { added, addedPaths, updatedPaths }
}

const escapeLike = (str: string) => str.replace(/[!%_]/g, '!$&')

/**
 * ライブラリ配下の LIKE パターン。区切り文字まで含めるので、`D:\\images` が
 * `D:\\images_old` のような兄弟ディレクトリにも一致しない。
 */
export const pathScopePattern = (libraryPath: string): string => {
  const withSep = libraryPath.endsWith(sep) ? libraryPath : libraryPath + sep
  return escapeLike(withSep) + '%'
}

export const syncLibrary = {
  run: async (
    mainWindow?: SyncWindow,
    options: { skipScan?: boolean; skipCleanup?: boolean } = {}
  ): Promise<{ added: number; removed: number; addedPaths: string[]; updatedPaths: string[] }> => {
    const libPath = dbManager.getCurrentLibraryPath()
    if (!libPath || !existsSync(libPath)) {
      console.log('[DB] Library sync skipped: libraryPath not set or invalid.')
      return { added: 0, removed: 0, addedPaths: [], updatedPaths: [] }
    }

    const send = (channel: string, ...args: unknown[]) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send(channel, ...args)
      }
    }

    // 前の実行の中断で立てたフラグは持たない (トークンが変わったときだけ中断する)
    const token = getSyncToken()
    let files: ScannedFile[] = []
    let filePaths = new Set<string>()

    if (!options.skipScan) {
      console.log(`[DB] Starting library sync for: ${libPath}`)
      send('scan:start')
      files = await scanDirectory(libPath)
      console.log(`[DB] Scanned ${files.length} files.`)
      filePaths = new Set(files.map((f) => f.path))
    }

    // 走査中にライブラリが切り替わったら、古い結果を登録しない
    if (token !== getSyncToken()) {
      console.log('[DB] Library sync aborted while scanning.')
      send('scan:complete')
      return { added: 0, removed: 0, addedPaths: [], updatedPaths: [] }
    }

    const { added, addedPaths, updatedPaths } = await addFilesInBatches(files, {
      token,
      onProgress: (current, total) => send('scan:progress', { total, current }),
      shouldAbort: () => !!mainWindow && mainWindow.isDestroyed(),
    })

    if (options.skipCleanup) {
      console.log(`[DB] Library sync (partial) completed. Added: ${added}`)
      send('scan:complete')
      return { added, removed: 0, addedPaths, updatedPaths }
    }

    // ライブラリ配下の登録済み画像だけを掃除対象にする
    const pattern = pathScopePattern(libPath)
    const imagesInScope = await getImagesInPathScope.get(pattern)

    if (options.skipScan) {
      console.log(`[DB] Scanning directory for cleanup: ${libPath}`)
      files = await scanDirectory(libPath)
      filePaths = new Set(files.map((f) => f.path))
    }

    const toDelete: string[] = []
    for (const img of imagesInScope) {
      if (!filePaths.has(img.filepath)) toDelete.push(img.filepath)
    }

    let removed = 0
    if (toDelete.length > 0) {
      console.log(`[DB] Sync: Removing ${toDelete.length} missing files in scope.`)
      const DELETE_BATCH_SIZE = 500
      for (let i = 0; i < toDelete.length; i += DELETE_BATCH_SIZE) {
        if (token !== getSyncToken() || (mainWindow && mainWindow.isDestroyed())) break
        removed += await deleteImagesBulkByPaths.run(toDelete.slice(i, i + DELETE_BATCH_SIZE))
        await new Promise((resolve) => setImmediate(resolve))
      }
    }

    console.log(`[DB] Library sync completed. Added: ${added}, Removed: ${removed}`)
    send('scan:complete')
    return { added, removed, addedPaths, updatedPaths }
  },
}
