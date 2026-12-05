/**
 * サムネイル生成の共通経路。
 *
 * `media://` の応答・先読みの両方がここを通る。キャッシュの置き場所もここで 1 つに決める。
 */
import { app } from 'electron'
import { join } from 'path'

import { ThumbnailService } from './thumbnail-service'
import { spawnThumbnailWorker } from './thumbnail-worker-host'
import { createOsThumbnailBuffer, getThumbnailQuality } from './thumbnail-os'
import {
  createThumbnailCache,
  getFileStamp,
  type FileStamp,
  type ThumbnailCache,
} from './thumbnail-cache'
import { warmThumbnails, type WarmThumbnailsResult } from './thumbnail-warm'

// サムネイル生成はワーカープロセスで行う (起動しない場合はメインプロセスで生成)
const thumbnailService = new ThumbnailService({ spawn: spawnThumbnailWorker })

let cache: ThumbnailCache | null = null
let disposed = false

/** 同じ画像の同時要求を 1 本にまとめる */
const inflight = new Map<string, Promise<Buffer>>()

/** ディスクキャッシュ。userData/thumbnails 以下に置く */
export function getThumbnailCache(): ThumbnailCache {
  if (!cache) {
    cache = createThumbnailCache({ root: join(app.getPath('userData'), 'thumbnails') })
  }
  return cache
}

/** 1 枚分のサムネイル (JPEG) を作る。OS 優先、失敗時はワーカー (sharp) */
export async function generateThumbnailBuffer(filePath: string): Promise<Buffer> {
  const osBuffer = getThumbnailQuality() === 'fast' ? await createOsThumbnailBuffer(filePath) : null
  return osBuffer ?? (await thumbnailService.createThumbnail(filePath))
}

/**
 * サムネイルを返す。キャッシュを先に見て、無ければ 1 回だけ生成して保存する。
 * 同じ元画像 (サイズ + mtime が同じ) の同時要求は 1 本にまとめる。
 */
export async function loadThumbnail(filePath: string, stamp: FileStamp): Promise<Buffer> {
  const thumbnailCache = getThumbnailCache()
  const cached = await thumbnailCache.read(filePath, stamp)
  if (cached) return cached

  const key = `${filePath}|${stamp.size}|${Math.floor(stamp.mtimeMs)}`
  const running = inflight.get(key)
  if (running) return running

  const job = (async () => {
    const buffer = await generateThumbnailBuffer(filePath)
    try {
      await thumbnailCache.write(filePath, buffer, stamp)
      void thumbnailCache.maybePrune()
    } catch (err) {
      console.error('[Thumbnail Cache Error]', err)
    }
    return buffer
  })()
  const forget = () => {
    if (inflight.get(key) === job) inflight.delete(key)
  }
  job.then(forget, forget)
  inflight.set(key, job)
  return job
}

/**
 * 表示範囲の先を温める。既にキャッシュがあるものは飛ばす。
 * 生成は 1 枚 30〜40 ms かかるので、同時実行数は控えめにする。
 */
export async function warmThumbnailFiles(
  filePaths: string[],
  concurrency = 3
): Promise<WarmThumbnailsResult> {
  const thumbnailCache = getThumbnailCache()
  return warmThumbnails(filePaths, {
    concurrency,
    isCached: (path) => thumbnailCache.has(path),
    generate: async (path) => {
      const stamp = await getFileStamp(path)
      if (!stamp) throw new Error(`file not found: ${path}`)
      const buffer = await generateThumbnailBuffer(path)
      await thumbnailCache.write(path, buffer, stamp)
    },
    shouldStop: () => disposed,
    onError: (path, error) => console.warn('[Thumbnail] prefetch failed:', path, error),
  })
}

export function disposeThumbnails() {
  disposed = true
  thumbnailService.dispose()
}
