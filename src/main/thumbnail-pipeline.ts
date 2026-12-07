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

/** 先読みの世代。ライブラリ切替で進めて実行中の先読みを止める */
let warmGeneration = 0

/** 先読みで生成中のパス。prefetch との二重生成を防ぐ */
const warming = new Map<string, Promise<void>>()

/** 実際に使えるキャッシュの上限に対する割合。これを超えたら登録直後の先読みをしない */
export const WARM_CACHE_LIMIT_RATIO = 0.8

/** 登録直後の先読みで同時に生成する枚数 */
export const DEFAULT_IMPORT_WARM_CONCURRENCY = 3

/** ディスクキャッシュ。userData/thumbnails 以下に置く */
export function getThumbnailCache(): ThumbnailCache {
  if (!cache) {
    cache = createThumbnailCache({
      root: join(app.getPath('userData'), 'thumbnails'),
      quality: getThumbnailQuality,
    })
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

/** 1 枚生成してキャッシュへ書く。同じパスを同時に生成しない */
async function generateIntoCache(filePath: string): Promise<void> {
  const running = warming.get(filePath)
  if (running) return running

  const job = (async () => {
    const stamp = await getFileStamp(filePath)
    if (!stamp) throw new Error(`file not found: ${filePath}`)
    const buffer = await generateThumbnailBuffer(filePath)
    await getThumbnailCache().write(filePath, buffer, stamp)
  })()
  const forget = () => {
    if (warming.get(filePath) === job) warming.delete(filePath)
  }
  job.then(forget, forget)
  warming.set(filePath, job)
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
    generate: generateIntoCache,
    shouldStop: () => disposed,
    onError: (path, error) => console.warn('[Thumbnail] prefetch failed:', path, error),
  })
}

/**
 * 登録直後の先読み。新規・更新された画像だけを対象にする (既存 DB の全件は温めない)。
 * キャッシュが上限に近いときは作ってもすぐ消えるので、何もせずに戻る。
 */
export async function warmImportedThumbnails(
  filePaths: string[],
  concurrency = DEFAULT_IMPORT_WARM_CONCURRENCY
): Promise<WarmThumbnailsResult> {
  const empty: WarmThumbnailsResult = { generated: 0, skipped: 0, failed: 0, stopped: false }
  const paths = [
    ...new Set(filePaths.filter((path) => typeof path === 'string' && path.length > 0)),
  ]
  if (disposed) return { ...empty, stopped: true }
  if (paths.length === 0) return empty
  // 計測用のスイッチ。先読み有無の A/B を同じビルドで取る (通常運用では設定しない)
  if (process.env.TAGGEDVIEWER_DISABLE_IMPORT_WARM === '1') {
    return { ...empty, skipped: paths.length }
  }

  const generation = warmGeneration
  const thumbnailCache = getThumbnailCache()

  const usage = await thumbnailCache.usage()
  if (usage.totalBytes >= usage.maxBytes * WARM_CACHE_LIMIT_RATIO) {
    console.log(
      `[Thumbnail] import warm skipped: cache ${usage.totalBytes} / ${usage.maxBytes} bytes`
    )
    return { ...empty, skipped: paths.length }
  }
  if (generation !== warmGeneration) return { ...empty, stopped: true }

  const result = await warmThumbnails(paths, {
    concurrency,
    isCached: (path) => thumbnailCache.has(path),
    generate: generateIntoCache,
    shouldStop: () => disposed || generation !== warmGeneration,
    onError: (path, error) => console.warn('[Thumbnail] import warm failed:', path, error),
  })
  console.log(
    `[Thumbnail] import warm: generated=${result.generated} skipped=${result.skipped} failed=${result.failed} stopped=${result.stopped}`
  )
  return result
}

/** ライブラリ切替時に呼ぶ。実行中の先読みは次の 1 枚の前で止まる */
export function cancelWarmThumbnails() {
  warmGeneration++
}

export function disposeThumbnails() {
  disposed = true
  thumbnailService.dispose()
}
