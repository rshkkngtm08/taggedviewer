import { watch, FSWatcher } from 'chokidar'
import { BrowserWindow } from 'electron'
import { promises as fs } from 'fs'
import { extname } from 'path'
import { insertImagesBulk, deleteImagesBulkByPaths } from '../db'
import { IMAGE_EXTENSIONS } from '../scanner'
import { warmImportedThumbnails } from '../thumbnail-pipeline'
import { processQueue } from './QueueService'

class WatcherService {
  private watcher: FSWatcher | null = null
  private mainWindow: BrowserWindow | null = null
  private addBuffer: Set<string> = new Set()
  private removeBuffer: Set<string> = new Set()
  private flushTimeout: NodeJS.Timeout | null = null

  setMainWindow(win: BrowserWindow) {
    this.mainWindow = win
  }

  async start(dirPath: string) {
    await this.stop()
    console.log(`[Watcher] Starting watch on ${dirPath}`)

    this.watcher = watch(dirPath, {
      ignored: /(^|[\\/\\\\])\../, // ignore dotfiles
      persistent: true,
      ignoreInitial: true,
      awaitWriteFinish: {
        stabilityThreshold: 1000,
        pollInterval: 100,
      },
    })

    this.watcher
      .on('add', (path) => this.queueAction('add', path))
      // 差し替えた画像は mtime とタグを更新する (add と同じ経路で登録し直す)
      .on('change', (path) => this.queueAction('add', path))
      .on('unlink', (path) => this.queueAction('remove', path))
      .on('error', (error) => console.error(`[Watcher] Error: ${error}`))
  }

  async stop() {
    if (this.watcher) {
      console.log('[Watcher] Stopping...')
      await this.watcher.close()
      this.watcher = null
    }
  }

  private isImage(filepath: string) {
    return IMAGE_EXTENSIONS.has(extname(filepath).toLowerCase())
  }

  private queueAction(action: 'add' | 'remove', filepath: string) {
    if (!this.isImage(filepath)) return

    if (action === 'add') {
      this.addBuffer.add(filepath)
      this.removeBuffer.delete(filepath)
    } else {
      this.removeBuffer.add(filepath)
      this.addBuffer.delete(filepath)
    }

    if (this.flushTimeout) clearTimeout(this.flushTimeout)
    this.flushTimeout = setTimeout(() => this.flush(), 2000)
  }

  private async flush() {
    const added = Array.from(this.addBuffer)
    const removed = Array.from(this.removeBuffer)
    this.addBuffer.clear()
    this.removeBuffer.clear()

    if (added.length === 0 && removed.length === 0) return

    let needsTagging = false
    const changedPaths: string[] = []
    try {
      if (removed.length > 0) {
        console.log(`[Watcher] Processing ${removed.length} removed files`)
        await deleteImagesBulkByPaths.run(removed)
      }

      if (added.length > 0) {
        console.log(`[Watcher] Processing ${added.length} added files`)
        const mtimes: Record<string, string> = {}
        for (const filepath of added) {
          try {
            mtimes[filepath] = (await fs.stat(filepath)).mtime.toISOString()
          } catch {
            // 消えていれば DB 側で除外される
          }
        }
        const results = await insertImagesBulk.run(added, mtimes)
        // 新規だけでなく、mtime が変わって付け直しになった画像もキューへ流す
        needsTagging = results.some((result) => result.inserted || result.updated)
        for (const result of results) {
          if (result.inserted || result.updated) changedPaths.push(result.filepath)
        }
      }

      if (this.mainWindow && !this.mainWindow.isDestroyed()) {
        this.mainWindow.webContents.send('scan:complete')

        if (needsTagging) {
          processQueue(this.mainWindow)
        }
      }

      // 追加・差し替えのサムネイルを裏で先読みする (失敗しても取り込みは成功)
      if (changedPaths.length > 0) {
        void warmImportedThumbnails(changedPaths).catch((err) => {
          console.error('[Watcher] Thumbnail warm failed:', err)
        })
      }
    } catch (e) {
      console.error('[Watcher] Error applying changes:', e)
    }
  }
}

export const watcherService = new WatcherService()
