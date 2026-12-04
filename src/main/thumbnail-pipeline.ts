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
import { createThumbnailCache, type ThumbnailCache } from './thumbnail-cache'
import { warmThumbnails, type WarmThumbnailsResult } from './thumbnail-warm'

// サムネイル生成はワーカープロセスで行う (起動しない場合はメインプロセスで生成)
const thumbnailService = new ThumbnailService({ spawn: spawnThumbnailWorker })

let cache: ThumbnailCache | null = null
let disposed = false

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
    isCached: (path) => thumbnailCache.exists(path),
    generate: async (path) => {
      const buffer = await generateThumbnailBuffer(path)
      await thumbnailCache.write(path, buffer)
    },
    shouldStop: () => disposed,
    onError: (path, error) => console.warn('[Thumbnail] prefetch failed:', path, error),
  })
}

export function disposeThumbnails() {
  disposed = true
  thumbnailService.dispose()
}
