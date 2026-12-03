import { Image, Tag } from '../types'
import { useState, useEffect, useRef, useCallback } from 'react'
import i18n from '../i18n'
import { ipc, on, removeAllListeners } from '../lib/ipc'
import { resolveProgressPhase } from '../lib/progress'

export interface UpdateStatus {
  available: boolean
  version?: string
  releaseName?: string
  releaseNotes?: string
  releaseDate?: string
  htmlUrl?: string
  info?: any
  checking: boolean
  dismissed?: boolean
  downloading?: boolean
  downloadPercent?: number
  downloaded?: boolean
}

export interface ScanProgress {
  current: number
  total: number
  phase?: 'scanning' | 'tagging'
}

export const useIpc = (loadData: () => void) => {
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
          htmlUrl: result.htmlUrl || 'https://github.com/yoctoseconds-i/taggedviewer/releases',
          info: result,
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
          phase?: 'scanning' | 'tagging'
        }
      ) => {
        const phase = resolveProgressPhase(data)
        setScanProgress({ total: data.total, current: data.current, phase })
        setIsScanning(data.current < data.total)

        // 進行中は2秒間隔、完了時は即時リロード
        const now = Date.now()
        if (now - lastReloadRef.current > 2000 || data.current === data.total) {
          lastReloadRef.current = now
          loadDataRef.current()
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

    on('app:update-available', (_: unknown, info: any) => {
      setUpdateStatus({
        available: true,
        version: info?.version,
        releaseNotes: typeof info?.releaseNotes === 'string' ? info.releaseNotes : undefined,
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

    on('app:update-downloaded', (_: unknown, info: any) => {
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
    if (dir) {
      setIsScanning(true)
      await ipc.scan.start(dir)
      setIsScanning(false)
      loadDataRef.current()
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
