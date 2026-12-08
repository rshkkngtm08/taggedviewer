/**
 * サムネイルのディスクキャッシュ。
 *
 * 1 枚 1 ファイル (JPEG) を 2 文字のサブディレクトリに分けて置く。
 * 容量の上限を超えたら、最後に使われたのが古いものから消す (LRU 代わりに mtime を使う)。
 */
import { createHash } from 'crypto'
import { join } from 'path'
import { mkdir, readdir, readFile, rename, stat, unlink, utimes, writeFile } from 'fs/promises'
import type { ThumbnailQuality } from './thumbnail-os'

/** 元画像の同一性。差し替えを古いサムネイルで表示しないためにキーへ含める */
export interface FileStamp {
  size: number
  mtimeMs: number
}

/** 元画像のサイズと mtime を取る。読めなければ null (404 扱い) */
export async function getFileStamp(filePath: string): Promise<FileStamp | null> {
  try {
    const stats = await stat(filePath)
    return { size: stats.size, mtimeMs: stats.mtimeMs }
  } catch {
    return null
  }
}

/** 512 MB。実データ 7,433 枚でも 1 枚あたり 20〜40 KB なので余裕がある */
export const DEFAULT_CACHE_MAX_BYTES = 512 * 1024 * 1024
/** 書き込みのたびに全走査しないよう、掃除はこの間隔で 1 回だけ */
export const DEFAULT_PRUNE_INTERVAL_MS = 5 * 60 * 1000

export interface CacheFileEntry {
  path: string
  size: number
  mtimeMs: number
}

export interface PruneResult {
  removed: number
  freedBytes: number
}

/**
 * 元画像のパスから、ハッシュ名のキャッシュ先 (JPEG) を決める。
 * stamp (サイズ + mtime) を渡すと、差し替え後の画像は別のキャッシュ先になる。
 */
/** 画質設定を省略したときのキー。品質を変えたら別のキャッシュになる */
export const DEFAULT_THUMBNAIL_CACHE_QUALITY: ThumbnailQuality = 'fast'

export function thumbnailCachePath(
  cacheRoot: string,
  filePath: string,
  stamp?: FileStamp,
  quality: ThumbnailQuality = DEFAULT_THUMBNAIL_CACHE_QUALITY
): string {
  const base = stamp ? `${filePath}|${stamp.size}|${Math.floor(stamp.mtimeMs)}` : filePath
  const hash = createHash('md5').update(`${base}|${quality}`).digest('hex')
  return join(cacheRoot, hash.slice(0, 2), `${hash}.jpg`)
}

/** 合計が上限を超える分を、古い順 (= mtime の小さい順) に選ぶ */
export function selectEvictions(entries: CacheFileEntry[], maxBytes: number): CacheFileEntry[] {
  if (entries.length === 0) return []
  const total = entries.reduce((sum, entry) => sum + entry.size, 0)
  if (total <= maxBytes) return []

  const sorted = [...entries].sort((a, b) => a.mtimeMs - b.mtimeMs)
  const evicted: CacheFileEntry[] = []
  let remaining = total
  for (const entry of sorted) {
    if (remaining <= maxBytes) break
    evicted.push(entry)
    remaining -= entry.size
  }
  return evicted
}

/** キャッシュディレクトリ直下の 2 文字ディレクトリを 1 段だけ走査する */
export async function collectCacheEntries(cacheRoot: string): Promise<CacheFileEntry[]> {
  let shards
  try {
    shards = await readdir(cacheRoot, { withFileTypes: true })
  } catch {
    return []
  }

  const entries: CacheFileEntry[] = []
  for (const shard of shards) {
    if (!shard.isDirectory()) continue
    const dir = join(cacheRoot, shard.name)
    let files
    try {
      files = await readdir(dir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const file of files) {
      if (!file.isFile() || !file.name.endsWith('.jpg')) continue
      const path = join(dir, file.name)
      try {
        const stats = await stat(path)
        entries.push({ path, size: stats.size, mtimeMs: stats.mtimeMs })
      } catch {
        // 消えたファイルは無視する
      }
    }
  }
  return entries
}

export interface ThumbnailCacheOptions {
  root: string
  maxBytes?: number
  pruneIntervalMs?: number
  /** キャッシュキーに含める画質。設定の変更を次の要求から反映する */
  quality?: () => ThumbnailQuality
  /** テスト用。時間の代わり */
  now?: () => number
}

export interface CacheUsage {
  totalBytes: number
  maxBytes: number
}

export interface ThumbnailCache {
  /** 元画像パスからキャッシュ先を返す */
  pathFor: (filePath: string, stamp?: FileStamp) => string
  exists: (filePath: string, stamp?: FileStamp) => Promise<boolean>
  /** 今の元画像に対するキャッシュがあるか (元画像の stat から stamp を作る) */
  has: (filePath: string) => Promise<boolean>
  /** キャッシュを読む。読んだものは「最近使った」扱いにする */
  read: (filePath: string, stamp?: FileStamp) => Promise<Buffer | null>
  /** 一時ファイルへ書いてから rename する (途中の JPEG を読ませない) */
  write: (filePath: string, buffer: Buffer, stamp?: FileStamp) => Promise<void>
  /** 現在の合計サイズと上限。先読みを始めてよいかの判定に使う */
  usage: () => Promise<CacheUsage>
  prune: () => Promise<PruneResult>
  /** 前回から間隔が空いていれば掃除する */
  maybePrune: () => Promise<PruneResult>
}

export function createThumbnailCache(options: ThumbnailCacheOptions): ThumbnailCache {
  const maxBytes = options.maxBytes ?? DEFAULT_CACHE_MAX_BYTES
  const pruneIntervalMs = options.pruneIntervalMs ?? DEFAULT_PRUNE_INTERVAL_MS
  const quality = options.quality ?? (() => DEFAULT_THUMBNAIL_CACHE_QUALITY)
  const now = options.now ?? Date.now

  let lastPruneAt = Number.NEGATIVE_INFINITY
  let pruning: Promise<PruneResult> | null = null
  let writeSeq = 0

  const pathFor = (filePath: string, stamp?: FileStamp) =>
    thumbnailCachePath(options.root, filePath, stamp, quality())

  const prune = (): Promise<PruneResult> => {
    if (pruning) return pruning
    lastPruneAt = now()

    const run = (async (): Promise<PruneResult> => {
      const entries = await collectCacheEntries(options.root)
      const evicted = selectEvictions(entries, maxBytes)
      let removed = 0
      let freedBytes = 0
      for (const entry of evicted) {
        try {
          await unlink(entry.path)
          removed++
          freedBytes += entry.size
        } catch {
          // すでに消えている場合は数えない
        }
      }
      if (removed > 0) console.log(`[Thumbnail] pruned ${removed} files (${freedBytes} bytes)`)
      return { removed, freedBytes }
    })()

    pruning = run
    run.finally(() => {
      if (pruning === run) pruning = null
    })
    return run
  }

  return {
    pathFor,
    async exists(filePath, stamp) {
      try {
        await stat(pathFor(filePath, stamp))
        return true
      } catch {
        return false
      }
    },
    async has(filePath) {
      const stamp = await getFileStamp(filePath)
      return stamp ? this.exists(filePath, stamp) : false
    },
    async read(filePath, stamp) {
      const path = pathFor(filePath, stamp)
      try {
        const buffer = await readFile(path)
        // mtime を更新して LRU の並びを保つ
        const stamp = new Date(now())
        await utimes(path, stamp, stamp).catch(() => {})
        return buffer
      } catch {
        return null
      }
    },
    async write(filePath, buffer, stamp) {
      const path = pathFor(filePath, stamp)
      await mkdir(join(path, '..'), { recursive: true })
      const tmp = `${path}.${process.pid}.${++writeSeq}.tmp`
      try {
        await writeFile(tmp, buffer)
        await rename(tmp, path)
      } catch (err) {
        await unlink(tmp).catch(() => {})
        throw err
      }
    },
    async usage() {
      const entries = await collectCacheEntries(options.root)
      return { totalBytes: entries.reduce((sum, entry) => sum + entry.size, 0), maxBytes }
    },
    prune,
    async maybePrune() {
      if (now() - lastPruneAt < pruneIntervalMs) return { removed: 0, freedBytes: 0 }
      return prune()
    },
  }
}
