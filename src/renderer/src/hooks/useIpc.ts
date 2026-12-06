import { Image, Tag, UpdateInfo } from '../types'
import { useState, useEffect, useRef, useCallback } from 'react'
import i18n from '../i18n'
import { ipc, on, removeAllListeners } from '../lib/ipc'
import { resolveProgressPhase, type ProgressPhase } from '../lib/progress'

export interface UpdateStatus {
  available: boolean
  version?: string
  releaseName?: string
  releaseNotes?: string
  releaseDate?: string
  htmlUrl?: string
  info?: UpdateInfo
  checking: boolean
  dismissed?: boolean
  downloading?: boolean
  downloadPercent?: number
  downloaded?: boolean
  /** MSIX (Microsoft Store) 版。更新は Store が配信する */
  storeManaged?: boolean
}

export interface ScanProgress {
  current: number
  total: number
  phase?: ProgressPhase
}

/** 同じフォルダかどうか (区切り文字と大文字小文字の差を無視する) */
const sameDirectory = (a: string, b: string) =>
  a.replace(/[\\/]+$/, '').toLowerCase() === b.replace(/[\\/]+$/, '').toLowerCase()

/** IPC で届く更新情報は unknown なので、UI が使う項目だけ取り出す */
function toUpdateInfo(value: unknown): UpdateInfo | undefined {
  if (!value || typeof value !== 'object') return undefined
  const info = value as Record<string, unknown>
  if (typeof info.version !== 'string') return undefined
  return {
    version: info.version,
    releaseName: typeof info.releaseName === 'string' ? info.releaseName : undefined,
    releaseDate: typeof info.releaseDate === 'string' ? info.releaseDate : undefined,
    releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : undefined,
  }
}

export const useIpc = (loadData: () => void, refreshTags?: () => void) => {
  const [isScanning, setIsScanning] = useState(false)
  const [scanProgress, setScanProgress] = useState<ScanProgress>({
    current: 0,
    total: 0,
    phase: 'scanning',
  })
  const [version, setVersion] = useState<string>('')
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>({
    available: false,
    checking: false,
    dismissed: false,
  })
  const lastReloadRef = useRef<number>(0)

  // loadData はフィルタやソートで作り直されるため、リスナー登録を再実行しないよう ref 経由で呼ぶ
  const loadDataRef = useRef(loadData)
  useEffect(() => {
    loadDataRef.current = loadData
  }, [loadData])

  // 進捗中は一覧を捨てずにタグの件数だけ取り直す
  const refreshTagsRef = useRef(refreshTags)
  useEffect(() => {
    refreshTagsRef.current = refreshTags
  }, [refreshTags])

  const checkForUpdates = useCallback(async () => {
    setUpdateStatus((s) => ({ ...s, checking: true }))
    try {
      const result = await ipc.app.checkForUpdates()
      if (result) {
        setUpdateStatus({
          available: !!result.available,
          version: result.version,
          releaseName: result.releaseName,
          releaseNotes: result.releaseNotes,
          releaseDate: result.releaseDate,
          htmlUrl: result.htmlUrl || 'https://github.com/rshkkngtm08/taggedviewer/releases',
          info: result,
          storeManaged: result.storeManaged === true,
          checking: false,
          dismissed: false,
        })
      } else {
        setUpdateStatus((s) => ({ ...s, checking: false }))
      }
    } catch {
      setUpdateStatus((s) => ({ ...s, checking: false }))
    }
  }, [])

  const dismissUpdate = () => {
    setUpdateStatus((s) => ({ ...s, dismissed: true }))
  }

  useEffect(() => {
    on(
      'scan:progress',
      (
        _: unknown,
        data: {
          total: number
          current: number
          image?: Image
          tags?: Tag[]
          phase?: ProgressPhase
        }
      ) => {
        const phase = resolveProgressPhase(data)
        setScanProgress({ total: data.total, current: data.current, phase })
        setIsScanning(data.current < data.total)

        // 進行中は 2 秒間隔でタグの件数だけ更新する。一覧は scan:complete で読み直すので、
        // 読み込み済みのページや Lightbox / スライドショーの位置を進捗で失わない
        const now = Date.now()
        if (now - lastReloadRef.current > 2000) {
          lastReloadRef.current = now
          refreshTagsRef.current?.()
        }
      }
    )

    on('scan:start', () => {
      setIsScanning(true)
    })

    on('scan:complete', () => {
      setIsScanning(false)
      loadDataRef.current()
    })

    on('app:update-available', (_: unknown, raw: unknown) => {
      const info = toUpdateInfo(raw)
      setUpdateStatus({
        available: true,
        version: info?.version,
        releaseNotes: info?.releaseNotes,
        info,
        checking: false,
        dismissed: false,
      })
    })

    on('app:update-not-available', () => {
      setUpdateStatus({ available: false, checking: false, dismissed: false })
    })

    on('app:download-progress', (_: unknown, percent: number) => {
      setUpdateStatus((s) => ({ ...s, downloading: true, downloadPercent: percent }))
    })

    on('app:update-downloaded', (_: unknown, raw: unknown) => {
      const info = toUpdateInfo(raw)
      setUpdateStatus((s) => ({
        ...s,
        available: true,
        downloading: false,
        downloaded: true,
        info: info ?? s.info,
      }))
    })

    const init = async () => {
      setVersion(await ipc.app.getVersion())
      checkForUpdates()
    }
    init()

    return () => {
      removeAllListeners('scan:progress')
      removeAllListeners('app:update-available')
      removeAllListeners('app:update-not-available')
      removeAllListeners('app:download-progress')
      removeAllListeners('app:update-downloaded')
      removeAllListeners('scan:start')
      removeAllListeners('scan:complete')
    }
  }, [checkForUpdates])

  const openFolder = async () => {
    const dir = await ipc.dialog.openDirectory()
    if (!dir) return

    setIsScanning(true)
    try {
      const current = await ipc.library.current()
      // 未接続、または別のフォルダを選んだときは、そのフォルダをライブラリとして開く。
      // 開いた状態で別のフォルダを選んでも、今のライブラリへ登録しない
      if (!current || !sameDirectory(current, dir)) {
        await ipc.library.open(dir)
        return
      }
      await ipc.scan.start(dir)
      loadDataRef.current()
    } catch (err) {
      console.error('[useIpc] Failed to open the folder', err)
    } finally {
      setIsScanning(false)
    }
  }

  const toggleFavorite = async (id: number) => {
    await ipc.db.toggleFavoriteTag(id)
    loadDataRef.current()
  }

  const toggleHidden = async (id: number) => {
    await ipc.db.toggleHiddenTag(id)
    loadDataRef.current()
  }

  const showItemInFolder = async (filepath: string) => {
    await ipc.shell.showItemInFolder(filepath)
  }

  const clearLibrary = async () => {
    if (!confirm(i18n.t('settings.clearConfirm'))) return
    await ipc.db.clear()
    loadDataRef.current()
  }

  const rescanLibrary = async () => {
    setIsScanning(true)
    await ipc.library.rescan()
    setIsScanning(false)
    loadDataRef.current()
  }

  const syncLibrary = async () => {
    setIsScanning(true)
    await ipc.library.sync()
    setIsScanning(false)
    loadDataRef.current()
  }

  const exportTags = useCallback(() => ipc.db.exportTags(), [])

  const importTags = useCallback(async () => {
    const result = await ipc.db.importTags()
    // タグが増えるので、サイドバーと一覧を読み直す
    if (result.success) loadDataRef.current()
    return result
  }, [])

  const downloadUpdate = useCallback(async () => {
    setUpdateStatus((s) => ({ ...s, downloading: true, downloadPercent: 0 }))
    const res = await ipc.app.downloadUpdate()
    if (!res?.success) setUpdateStatus((s) => ({ ...s, downloading: false }))
  }, [])

  const installUpdate = useCallback(() => ipc.app.installUpdate(), [])

  const openLibrary = useCallback(() => ipc.library.open(), [])
  const getCurrentLibrary = useCallback(() => ipc.library.current(), [])

  return {
    isScanning,
    setIsScanning,
    scanProgress,
    openFolder,
    toggleFavorite,
    toggleHidden,
    showItemInFolder,
    clearLibrary,
    checkForUpdates,

    syncLibrary,
    exportTags,
    importTags,
    version,
    updateStatus,
    dismissUpdate,
    downloadUpdate,
    installUpdate,
    rescanLibrary,
    openLibrary,
    getCurrentLibrary,
  }
}
