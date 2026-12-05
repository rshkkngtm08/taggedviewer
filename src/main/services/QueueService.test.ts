// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { processQueue, setTargetThreads, stopQueue, stopQueueAndWait } from './QueueService'
import * as db from '../db'
import * as tagger from '../tagger'
import { BrowserWindow } from 'electron'

vi.mock('../db', () => ({
  getUnprocessedImages: { get: vi.fn() },
  getSettings: { get: vi.fn() },
  processImageResultsBulk: { run: vi.fn() },
}))

vi.mock('../tagger', () => ({
  generateTags: vi.fn(),
}))

describe('QueueService', () => {
  let mockWin: any

  beforeEach(() => {
    vi.clearAllMocks()
    mockWin = {
      isDestroyed: vi.fn().mockReturnValue(false),
      webContents: {
        send: vi.fn(),
      },
    }
  })

  it('should process images in the queue and use bulk insertion', async () => {
    const mockImages = [
      { id: 1, filepath: 'test1.jpg' },
      { id: 2, filepath: 'test2.jpg' },
    ]
    ;(db.getUnprocessedImages.get as any).mockResolvedValue(mockImages)
    ;(db.getSettings.get as any).mockResolvedValue({ threadCount: 1 })
    ;(tagger.generateTags as any).mockResolvedValue(['tag1', 'tag2'])

    const result = await processQueue(mockWin as BrowserWindow)

    expect(result.success).toBe(true)
    expect(result.count).toBe(2)
    expect(tagger.generateTags).toHaveBeenCalledTimes(2)
    // processImageResultsBulk.run is called at least once (at the end of workersPromise)
    expect(db.processImageResultsBulk.run).toHaveBeenCalled()
    expect(mockWin.webContents.send).toHaveBeenCalledWith('scan:progress', expect.anything())
  })

  it('開始時点でタグ付けフェーズだと分かるよう phase を送る', async () => {
    const mockImages = [
      { id: 1, filepath: 'test1.jpg' },
      { id: 2, filepath: 'test2.jpg' },
    ]
    ;(db.getUnprocessedImages.get as any).mockResolvedValue(mockImages)
    ;(db.getSettings.get as any).mockResolvedValue({ threadCount: 1 })
    ;(tagger.generateTags as any).mockResolvedValue(['tag'])

    await processQueue(mockWin as BrowserWindow)

    const events = (mockWin.webContents.send as any).mock.calls
      .filter((call: any[]) => call[0] === 'scan:progress')
      .map((call: any[]) => call[1])

    // 最初のイベントは image を持たないので、phase がないとスキャンと区別できない
    expect(events[0]).toEqual({ total: 2, current: 0, phase: 'tagging' })
    // すべてのイベントがタグ付けフェーズで、画像付きの進捗も含まれる
    // (進捗は 200ms でスロットリングされるため、枚数は固定しない)
    expect(events.every((e: any) => e.phase === 'tagging')).toBe(true)
    expect(events.some((e: any) => e.image && e.tags)).toBe(true)
  })

  it('開始待ちの間に停止されたら設定で再開しない', async () => {
    let releaseQueue: ((images: any[]) => void) | null = null
    ;(db.getUnprocessedImages.get as any).mockImplementation(
      () => new Promise((resolve) => (releaseQueue = resolve))
    )
    ;(db.getSettings.get as any).mockResolvedValue({ threadCount: 2 })
    ;(tagger.generateTags as any).mockResolvedValue(['tag'])

    // キュー取得を待つ間にライブラリが切り替わる
    const running = processQueue(mockWin as BrowserWindow)
    stopQueue()
    releaseQueue!([{ id: 1, filepath: 'test1.jpg' }])

    const result = await running

    // 設定からスレッド数を読み直して古いライブラリの処理を始めない
    expect(tagger.generateTags).not.toHaveBeenCalled()
    expect(result.count).toBe(0)
    expect(result.canceled).toBe(true)
  })

  it('stopQueueAndWait は実行中のキューが終わるまで待つ', async () => {
    const mockImages = Array.from({ length: 10 }, (_, i) => ({ id: i, filepath: `test${i}.jpg` }))
    ;(db.getUnprocessedImages.get as any).mockResolvedValue(mockImages)
    ;(db.getSettings.get as any).mockResolvedValue({ threadCount: 2 })
    ;(tagger.generateTags as any).mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 30))
      return ['tag']
    })

    const running = processQueue(mockWin as BrowserWindow)
    await new Promise((r) => setTimeout(r, 10))
    await stopQueueAndWait()

    const result = await running
    expect(result.count).toBeLessThan(10)
  })

  it('停止後の結果は保存しない', async () => {
    const mockImages = Array.from({ length: 10 }, (_, i) => ({ id: i, filepath: `test${i}.jpg` }))
    ;(db.getUnprocessedImages.get as any).mockResolvedValue(mockImages)
    ;(db.getSettings.get as any).mockResolvedValue({ threadCount: 1 })
    ;(tagger.generateTags as any).mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 20))
      return ['tag']
    })

    const running = processQueue(mockWin as BrowserWindow)
    await new Promise((r) => setTimeout(r, 30))
    stopQueue()
    await running

    // 保持している結果を古いライブラリの DB へ書き込まない
    await new Promise((r) => setTimeout(r, 60))
    expect(db.processImageResultsBulk.run).not.toHaveBeenCalled()
  })

  it('should stop when thread count is reduced', async () => {
    const mockImages = Array.from({ length: 10 }, (_, i) => ({ id: i, filepath: `test${i}.jpg` }))
    ;(db.getUnprocessedImages.get as any).mockResolvedValue(mockImages)
    ;(db.getSettings.get as any).mockResolvedValue({ threadCount: 2 })
    ;(tagger.generateTags as any).mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 50))
      return ['tag']
    })

    // Start processing
    const processingPromise = processQueue(mockWin as BrowserWindow)

    // Immediately reduce threads to 0 (or smaller than current active)
    await new Promise((r) => setTimeout(r, 20))
    setTargetThreads(0)

    const result = await processingPromise
    // It should have processed some but stopped
    expect(result.count).toBeLessThan(10)
  })
})
