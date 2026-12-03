import { BrowserWindow } from 'electron'
import { generateTags } from '../tagger'
import { getUnprocessedImages, getSettings, processImageResultsBulk } from '../db'
import type { Image } from '../../shared/types'

let currentTargetThreads = 2
let isProcessing = false

// 0 を渡すと実行中のワーカーを止める
export const setTargetThreads = (count: number) => {
  currentTargetThreads = count
}

/** 実行中のキューを止める (次の processQueue で設定から再開する) */
export const stopQueue = () => {
  currentTargetThreads = 0
}

export async function processQueue(win: BrowserWindow) {
  if (isProcessing) return { success: true, alreadyRunning: true }
  isProcessing = true

  try {
    const queue = await getUnprocessedImages.get()
    const settings = await getSettings.get()
    currentTargetThreads = Math.max(1, settings.threadCount || 2)

    console.log(
      `[QueueService] Found ${queue.length} unprocessed images. Threads: ${currentTargetThreads}`
    )

    const totalToProcess = queue.length
    if (totalToProcess === 0) return { success: true, count: 0 }

    if (!win.isDestroyed()) {
      // 最初のイベントは image を持たないので、タグ付けだと分かるよう phase を付ける
      win.webContents.send('scan:progress', { total: totalToProcess, current: 0, phase: 'tagging' })
    }

    let processedCount = 0
    let resultsBuffer: { imageId: number; tagNames: string[] }[] = []
    let lastProgressUpdate = 0
    const PROGRESS_THROTTLE_MS = 200

    const flushResults = async () => {
      const batch = resultsBuffer
      resultsBuffer = []
      if (batch.length > 0) await processImageResultsBulk.run(batch)
    }

    const processOne = async (image: Image) => {
      const tags = await generateTags(image.filepath)
      resultsBuffer.push({ imageId: image.id, tagNames: tags })
      processedCount++

      const now = Date.now()
      if (now - lastProgressUpdate > PROGRESS_THROTTLE_MS || queue.length === 0) {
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

    const worker = async () => {
      while (queue.length > 0) {
        if (win.isDestroyed() || currentTargetThreads === 0) break
        const image = queue.shift()
        if (!image) break
        try {
          await processOne(image)
        } catch (e) {
          console.error(`Error processing ${image.filepath}`, e)
        }
      }
    }

    const workerCount = Math.min(currentTargetThreads, totalToProcess)
    await Promise.all(Array.from({ length: workerCount }, () => worker()))
    await flushResults()

    return { success: true, count: processedCount }
  } finally {
    isProcessing = false
  }
}
