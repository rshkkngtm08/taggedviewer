import { BrowserWindow } from 'electron'
import { generateTags } from '../tagger'
import { getUnprocessedImages, getSettings, processImageResultsBulk } from '../db'
import type { Image } from '../../shared/types'

/** 一度にメモリへ載せる未処理画像の数 */
const BATCH_SIZE = 200

let currentTargetThreads = 2
let isProcessing = false
// ライブラリ切替のたびに進める世代。古い実行の結果は保存しない
let generation = 0
let activeRun: Promise<QueueResult> | null = null

export interface QueueResult {
  success: boolean
  alreadyRunning?: boolean
  canceled?: boolean
  count?: number
  failed?: number
}

// 0 を渡すと実行中のワーカーを止める
export const setTargetThreads = (count: number) => {
  currentTargetThreads = count
}

/** 実行中のキューを止める。終わるのを待つときは stopQueueAndWait を使う */
export const stopQueue = () => {
  currentTargetThreads = 0
  generation++
}

/**
 * 実行中のキューを止めて、終わるまで待つ。
 * DB を切り替える前に呼ぶ (古いキューが新しい DB へ書かないようにする)。
 */
export const stopQueueAndWait = async () => {
  stopQueue()
  const running = activeRun
  if (!running) return
  try {
    await running
  } catch {
    // 実行側の失敗はログに任せる
  }
}

export async function processQueue(win: BrowserWindow): Promise<QueueResult> {
  if (isProcessing) return { success: true, alreadyRunning: true }
  isProcessing = true
  const myGeneration = generation
  const run = runQueue(win, myGeneration)
  activeRun = run
  try {
    return await run
  } finally {
    isProcessing = false
    if (activeRun === run) activeRun = null
  }
}

async function runQueue(win: BrowserWindow, myGeneration: number): Promise<QueueResult> {
  const stopped = () => myGeneration !== generation

  try {
    const totalToProcess = await getUnprocessedImages.count()
    const settings = await getSettings.get()
    // 開始を待つ間に停止されていたら、設定からスレッド数を戻さない
    if (stopped()) return { success: true, count: 0, canceled: true }
    currentTargetThreads = Math.max(1, settings.threadCount || 2)

    console.log(
      `[QueueService] Found ${totalToProcess} unprocessed images. Threads: ${currentTargetThreads}`
    )

    if (totalToProcess === 0) return { success: true, count: 0 }

    if (!win.isDestroyed()) {
      // 最初のイベントは image を持たないので、タグ付けだと分かるよう phase を付ける
      win.webContents.send('scan:progress', { total: totalToProcess, current: 0, phase: 'tagging' })
    }

    let processedCount = 0
    let failedCount = 0
    let resultsBuffer: { imageId: number; tagNames: string[] }[] = []
    let lastProgressUpdate = 0
    const PROGRESS_THROTTLE_MS = 200

    const flushResults = async () => {
      const batch = resultsBuffer
      resultsBuffer = []
      // 切替後は別のライブラリの DB なので書き込まない
      if (batch.length === 0 || stopped()) return
      await processImageResultsBulk.run(batch)
    }

    const processOne = async (image: Image) => {
      const tags = await generateTags(image.filepath)
      // 推論中に切り替わったら結果を使わない (別のライブラリの DB に書かない)
      if (stopped()) return
      resultsBuffer.push({ imageId: image.id, tagNames: tags })
      processedCount++

      const now = Date.now()
      if (now - lastProgressUpdate > PROGRESS_THROTTLE_MS) {
        lastProgressUpdate = now
        if (!win.isDestroyed()) {
          win.webContents.send('scan:progress', {
            total: totalToProcess,
            current: processedCount,
            image,
            tags: tags.map((t) => ({ name: t })),
            phase: 'tagging',
          })
        }
      }

      if (resultsBuffer.length >= 10) await flushResults()
    }

    const runBatch = async (batch: Image[]) => {
      const queue = [...batch]
      const worker = async () => {
        while (queue.length > 0) {
          if (win.isDestroyed() || currentTargetThreads === 0 || stopped()) break
          const image = queue.shift()
          if (!image) break
          try {
            await processOne(image)
          } catch (e) {
            // 失敗した画像は processed にしない (次回の実行で再試行する)
            failedCount++
            console.error(`Error processing ${image.filepath}`, e)
          }
        }
      }

      const workerCount = Math.min(currentTargetThreads, batch.length)
      await Promise.all(Array.from({ length: workerCount }, () => worker()))
      await flushResults()
    }

    // 未処理を全件メモリへ載せず、LIMIT で少しずつ取って処理する
    while (!stopped() && !win.isDestroyed() && currentTargetThreads > 0) {
      const batch = await getUnprocessedImages.batch(BATCH_SIZE)
      if (batch.length === 0) break
      await runBatch(batch)
      // 最後のバッチに届いたら次の取得は不要 (空振りを 1 回減らす)
      if (batch.length < BATCH_SIZE) break
    }

    return { success: true, count: processedCount, failed: failedCount }
  } catch (error) {
    // 切替や DB クローズで落ちても、IPC 呼び出しは reject させない
    console.error('[QueueService] Failed to run the queue', error)
    return { success: false, failed: 1 }
  }
}
