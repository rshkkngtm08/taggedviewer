import { renderHook, act } from '@testing-library/react'
import { useIpc } from './useIpc'
import { vi, describe, it, expect, beforeEach } from 'vitest'

// Mock Electron IPC
const mockInvoke = vi.fn()
const mockOn = vi.fn()
const mockRemoveAllListeners = vi.fn()

Object.defineProperty(window, 'electron', {
  value: {
    ipcRenderer: {
      invoke: mockInvoke,
      on: mockOn,
      removeAllListeners: mockRemoveAllListeners,
    },
  },
  writable: true,
})

// Mock react-i18next
vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => {} },
  useTranslation: () => ({
    t: (key: string) => key,
    i18n: {
      changeLanguage: vi.fn(),
    },
  }),
}))

describe('useIpc hook', () => {
  const mockLoadData = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    mockInvoke.mockImplementation((channel) => {
      if (channel === 'app:getVersion') return Promise.resolve('1.0.0')
      return Promise.resolve(null)
    })
  })

  it('renders without crashing', () => {
    const { result } = renderHook(() => useIpc(mockLoadData))
    expect(result.current).toBeDefined()
  })

  it('sets up scan progress listeners on mount', () => {
    renderHook(() => useIpc(mockLoadData))

    expect(mockOn).toHaveBeenCalledWith('scan:progress', expect.any(Function))
    expect(mockOn).toHaveBeenCalledWith('scan:start', expect.any(Function))
    expect(mockOn).toHaveBeenCalledWith('scan:complete', expect.any(Function))
  })

  it('removes listeners on unmount', () => {
    const { unmount } = renderHook(() => useIpc(mockLoadData))
    unmount()

    expect(mockRemoveAllListeners).toHaveBeenCalledWith('scan:progress')
    expect(mockRemoveAllListeners).toHaveBeenCalledWith('scan:complete')
  })

  it('updates scanProgress with correct phase for scanning vs tagging', () => {
    let progressCallback: any = null
    mockOn.mockImplementation((event, cb) => {
      if (event === 'scan:progress') {
        progressCallback = cb
      }
    })

    const { result } = renderHook(() => useIpc(mockLoadData))

    // 1. Scanning phase (no image)
    act(() => {
      progressCallback(null, { total: 100, current: 10 })
    })
    expect(result.current.scanProgress.phase).toBe('scanning')
    expect(result.current.isScanning).toBe(true)

    // 2. Tagging phase (with image)
    act(() => {
      progressCallback(null, {
        total: 100,
        current: 50,
        image: { id: 1, filepath: 'a.png', scanned_at: '' },
      })
    })
    expect(result.current.scanProgress.phase).toBe('tagging')
    expect(result.current.isScanning).toBe(true)
  })

  it('ライブラリ未接続でフォルダを選ぶと、そのフォルダをライブラリとして開く', async () => {
    mockInvoke.mockImplementation((channel: string) => {
      if (channel === 'dialog:openDirectory') return Promise.resolve('D:\\pics')
      if (channel === 'lib:current') return Promise.resolve(null)
      return Promise.resolve(null)
    })

    const { result } = renderHook(() => useIpc(mockLoadData))
    await act(async () => {
      await result.current.openFolder()
    })

    expect(mockInvoke).toHaveBeenCalledWith('lib:open', 'D:\\pics')
    expect(mockInvoke).not.toHaveBeenCalledWith('scan:start', expect.anything())
  })

  it('別のフォルダを選んだときは、現在のライブラリへ登録せず切り替える', async () => {
    mockInvoke.mockImplementation((channel: string) => {
      if (channel === 'dialog:openDirectory') return Promise.resolve('D:\\pics')
      if (channel === 'lib:current') return Promise.resolve('D:\\other')
      return Promise.resolve(null)
    })

    const { result } = renderHook(() => useIpc(mockLoadData))
    await act(async () => {
      await result.current.openFolder()
    })

    expect(mockInvoke).toHaveBeenCalledWith('lib:open', 'D:\\pics')
    expect(mockInvoke).not.toHaveBeenCalledWith('scan:start', 'D:\\pics')
  })

  it('同じフォルダを選んだときは現在のライブラリをスキャンする', async () => {
    mockInvoke.mockImplementation((channel: string) => {
      if (channel === 'dialog:openDirectory') return Promise.resolve('D:\\pics')
      if (channel === 'lib:current') return Promise.resolve('d:\\pics\\')
      return Promise.resolve(null)
    })

    const { result } = renderHook(() => useIpc(mockLoadData))
    await act(async () => {
      await result.current.openFolder()
    })

    expect(mockInvoke).toHaveBeenCalledWith('scan:start', 'D:\\pics')
    expect(mockInvoke).not.toHaveBeenCalledWith('lib:open', expect.anything())
    expect(mockLoadData).toHaveBeenCalled()
  })

  it('フォルダを開けなかったときもスピナーを戻す', async () => {
    mockInvoke.mockImplementation((channel: string) => {
      if (channel === 'dialog:openDirectory') return Promise.resolve('D:\\pics')
      if (channel === 'lib:current') return Promise.resolve('D:\\pics')
      if (channel === 'scan:start') return Promise.reject(new Error('No library open'))
      return Promise.resolve(null)
    })

    const { result } = renderHook(() => useIpc(mockLoadData))
    await act(async () => {
      await result.current.openFolder()
    })

    expect(result.current.isScanning).toBe(false)
  })

  it('タグ付けの進捗では一覧を読み直さず、タグ一覧だけ更新する', () => {
    mockOn.mockReset()
    let progress: any = null
    mockOn.mockImplementation((event: string, callback: any) => {
      if (event === 'scan:progress') progress = callback
    })
    const refreshTags = vi.fn()

    renderHook(() => useIpc(mockLoadData, refreshTags))
    act(() => {
      progress(null, { total: 100, current: 40, image: { id: 1, filepath: 'a.png' } })
    })

    expect(refreshTags).toHaveBeenCalled()
    expect(mockLoadData).not.toHaveBeenCalled()
  })

  it('スキャン完了で一覧を読み直す', () => {
    mockOn.mockReset()
    let complete: any = null
    mockOn.mockImplementation((event: string, callback: any) => {
      if (event === 'scan:complete') complete = callback
    })

    renderHook(() => useIpc(mockLoadData))
    act(() => {
      complete()
    })

    expect(mockLoadData).toHaveBeenCalled()
  })
})
