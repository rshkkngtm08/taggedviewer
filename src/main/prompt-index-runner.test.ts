// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { BrowserWindow } from 'electron'

const mocks = vi.hoisted(() => ({
  countUnindexed: vi.fn(),
  listUnindexed: vi.fn(),
  savePrompts: vi.fn(),
  indexPrompts: vi.fn(),
  readPromptText: vi.fn(),
}))

vi.mock('./db', () => ({
  countUnindexedImages: { get: mocks.countUnindexed },
  getUnindexedImageFiles: { get: mocks.listUnindexed },
  saveImagePrompts: { run: mocks.savePrompts },
}))

vi.mock('./prompt-index', () => ({ indexPrompts: mocks.indexPrompts }))

vi.mock('./prompt-metadata', () => ({ readPromptText: mocks.readPromptText }))

import { isPromptIndexRunning, runPromptIndex, stopPromptIndex } from './prompt-index-runner'

const createWindow = (destroyed = false) =>
  ({
    isDestroyed: () => destroyed,
    webContents: { send: vi.fn() },
  }) as unknown as BrowserWindow

describe('runPromptIndex', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.countUnindexed.mockResolvedValue(5)
    mocks.indexPrompts.mockResolvedValue({ indexed: 5, failed: 0, stopped: false })
  })

  it('未索引が 0 件なら索引処理を呼ばずに終わる', async () => {
    mocks.countUnindexed.mockResolvedValue(0)
    const win = createWindow()

    await expect(runPromptIndex(win)).resolves.toEqual({
      indexed: 0,
      failed: 0,
      stopped: false,
    })

    expect(mocks.indexPrompts).not.toHaveBeenCalled()
    // 終了は total=0 で伝える
    expect(win!.webContents.send).toHaveBeenCalledWith('prompt:progress', { current: 0, total: 0 })
  })

  it('進捗を prompt:progress で送り、終了時に total=0 を送る', async () => {
    const win = createWindow()
    mocks.indexPrompts.mockImplementation(async (opts: any) => {
      opts.onProgress({ processed: 2, total: 5 })
      return { indexed: 2, failed: 0, stopped: false }
    })

    await runPromptIndex(win)

    expect(win!.webContents.send).toHaveBeenNthCalledWith(1, 'prompt:progress', {
      current: 2,
      total: 5,
    })
    expect(win!.webContents.send).toHaveBeenLastCalledWith('prompt:progress', {
      current: 0,
      total: 0,
    })
  })

  it('DB と読み取り処理のコールバックを配線する', async () => {
    mocks.countUnindexed.mockResolvedValue(7)
    let received: any
    mocks.indexPrompts.mockImplementation(async (opts: any) => {
      received = opts
      return { indexed: 0, failed: 0, stopped: false }
    })

    await runPromptIndex()

    expect(received.totalUnindexed()).toBe(7)
    await received.listUnindexed(200, 0)
    expect(mocks.listUnindexed).toHaveBeenCalledWith(200, 0)

    await received.readText('C:/lib/a.png')
    expect(mocks.readPromptText).toHaveBeenCalledWith('C:/lib/a.png')

    // PNG 以外は読まずに空として索引化する
    await expect(received.readText('C:/lib/b.jpg')).resolves.toEqual({})
    expect(mocks.readPromptText).toHaveBeenCalledTimes(1)

    const rows = [{ imageId: 1, prompt: 'cat' }]
    await received.save(rows)
    expect(mocks.savePrompts).toHaveBeenCalledWith(rows)

    expect(received.shouldStop()).toBe(false)
    stopPromptIndex()
    expect(received.shouldStop()).toBe(true)
  })

  it('実行中は二重に走らず stopped を返す', async () => {
    let finish: (value: unknown) => void = () => {}
    mocks.indexPrompts.mockImplementation(
      () => new Promise((resolve) => (finish = resolve)) as Promise<any>
    )
    const win = createWindow()

    const first = runPromptIndex(win)
    await vi.waitFor(() => expect(mocks.indexPrompts).toHaveBeenCalledTimes(1))
    expect(isPromptIndexRunning()).toBe(true)

    await expect(runPromptIndex(win)).resolves.toEqual({ indexed: 0, failed: 0, stopped: true })

    finish({ indexed: 1, failed: 0, stopped: false })
    await expect(first).resolves.toEqual({ indexed: 1, failed: 0, stopped: false })
    expect(isPromptIndexRunning()).toBe(false)
  })

  it('索引処理が例外を投げても stopped を返し、次の実行は走る', async () => {
    const win = createWindow()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.indexPrompts.mockRejectedValueOnce(new Error('boom'))

    await expect(runPromptIndex(win)).resolves.toEqual({ indexed: 0, failed: 0, stopped: true })
    expect(error).toHaveBeenCalled()
    error.mockRestore()
    expect(isPromptIndexRunning()).toBe(false)

    mocks.indexPrompts.mockResolvedValue({ indexed: 3, failed: 0, stopped: false })
    await expect(runPromptIndex(win)).resolves.toMatchObject({ indexed: 3 })
  })

  it('進捗は 200ms に間引いて送る', async () => {
    const win = createWindow()
    mocks.indexPrompts.mockImplementation(async (opts: any) => {
      for (let i = 1; i <= 5; i++) opts.onProgress({ processed: i, total: 5 })
      return { indexed: 5, failed: 0, stopped: false }
    })

    await runPromptIndex(win)

    const progress = (win!.webContents.send as any).mock.calls.filter(
      (call: any[]) => call[0] === 'prompt:progress'
    )
    // 最初の 1 回 + 終了の total=0 だけ
    expect(progress).toHaveLength(2)
    expect(progress[0][1]).toEqual({ current: 1, total: 5 })
    expect(progress[1][1]).toEqual({ current: 0, total: 0 })
  })

  it('破棄済みのウィンドウには進捗を送らない', async () => {
    const win = createWindow(true)
    mocks.indexPrompts.mockImplementation(async (opts: any) => {
      opts.onProgress({ processed: 1, total: 5 })
      return { indexed: 1, failed: 0, stopped: false }
    })

    await runPromptIndex(win)

    expect(win!.webContents.send).not.toHaveBeenCalled()
  })
})
