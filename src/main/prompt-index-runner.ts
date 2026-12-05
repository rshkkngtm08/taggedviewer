/**
 * 未索引の画像をバックグラウンドで索引化する。
 * 進捗は `prompt:progress` でレンダラーへ送る (total=0 で終了を伝える)。
 */
import type { BrowserWindow } from 'electron'
import { extname } from 'path'

import { countUnindexedImages, getUnindexedImageFiles, saveImagePrompts } from './db'
import { indexPrompts, type PromptIndexResult } from './prompt-index'
import { readPromptText } from './prompt-metadata'

let running = false
let cancelled = false

/** 進捗の送信間隔。1 枚ごとに IPC を送らない */
const PROGRESS_INTERVAL_MS = 200

export function stopPromptIndex() {
  cancelled = true
}

export function isPromptIndexRunning() {
  return running
}

export async function runPromptIndex(win?: BrowserWindow | null): Promise<PromptIndexResult> {
  if (running) return { indexed: 0, failed: 0, stopped: true }
  running = true
  cancelled = false

  try {
    const total = await countUnindexedImages.get()
    if (total === 0) return { indexed: 0, failed: 0, stopped: false }

    let lastProgressAt = 0
    return await indexPrompts({
      totalUnindexed: () => total,
      listUnindexed: (limit, afterId) => getUnindexedImageFiles.get(limit, afterId),
      readText: async (filepath) => {
        // 読めるのは PNG のテキストチャンクだけ。他形式は読まずに空で索引化する
        if (extname(filepath).toLowerCase() !== '.png') return {}
        return readPromptText(filepath)
      },
      save: (rows) => saveImagePrompts.run(rows),
      shouldStop: () => cancelled,
      onProgress: ({ processed, total: all }) => {
        const now = Date.now()
        if (now - lastProgressAt < PROGRESS_INTERVAL_MS) return
        lastProgressAt = now
        if (win && !win.isDestroyed()) {
          win.webContents.send('prompt:progress', { current: processed, total: all })
        }
      },
    })
  } catch (err) {
    console.error('[PromptIndex] failed:', err)
    return { indexed: 0, failed: 0, stopped: true }
  } finally {
    running = false
    if (win && !win.isDestroyed()) {
      win.webContents.send('prompt:progress', { current: 0, total: 0 })
    }
  }
}
