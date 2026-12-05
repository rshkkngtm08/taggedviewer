import { promises as fs } from 'fs'
import { join, extname } from 'path'
import { createLimiter } from './limiter'

export const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'])

const IGNORED_DIRECTORIES = new Set([
  '.taggedviewer',
  '.git',
  '.svn',
  '.hg',
  'node_modules',
  '$recycle.bin',
  'system volume information',
])

const STAT_CONCURRENCY = 32
const DIR_CONCURRENCY = 4

// stat はディレクトリごとではなくスキャン全体で 32 件までにする
// (階層が深いと 4 並列の再帰 × 32 stat で数百件同時に開いてしまう)
const statLimiter = createLimiter(STAT_CONCURRENCY)

export interface ScannedFile {
  path: string
  mtime: Date
}

/** 同時実行数を制限して配列を処理する */
async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let nextIndex = 0

  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = nextIndex++
      if (index >= items.length) break
      results[index] = await fn(items[index])
    }
  })

  await Promise.all(runners)
  return results
}

// 同時並行数制御付きの stat 取得ヘルパー
async function getFileStatsWithLimit(
  filePaths: string[],
  onProgress?: (file: ScannedFile) => Promise<void>
): Promise<ScannedFile[]> {
  const stats = await Promise.all(
    filePaths.map((filePath) =>
      statLimiter(async () => {
        try {
          const stat = await fs.stat(filePath)
          return { path: filePath, mtime: stat.mtime }
        } catch {
          return null
        }
      })
    )
  )

  const results: ScannedFile[] = []
  for (const file of stats) {
    if (!file) continue
    results.push(file)
    if (onProgress) await onProgress(file)
  }
  return results
}

export async function scanDirectory(
  dir: string,
  onProgress?: (file: ScannedFile) => Promise<void>
): Promise<ScannedFile[]> {
  let entries
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch (err) {
    console.error(`Error scanning ${dir}:`, err)
    return []
  }

  const candidateFiles: string[] = []
  const subDirs: string[] = []

  for (const entry of entries) {
    if (entry.isDirectory()) {
      const lowerName = entry.name.toLowerCase()
      if (entry.name.startsWith('.') || IGNORED_DIRECTORIES.has(lowerName)) continue
      subDirs.push(join(dir, entry.name))
    } else if (entry.isFile()) {
      if (IMAGE_EXTENSIONS.has(extname(entry.name).toLowerCase())) {
        candidateFiles.push(join(dir, entry.name))
      }
    }
  }

  const results: ScannedFile[] = []
  if (candidateFiles.length > 0) {
    results.push(...(await getFileStatsWithLimit(candidateFiles, onProgress)))
  }

  // サブディレクトリは並列に走査する (結果の順序は問わない)
  const nested = await mapWithConcurrency(subDirs, DIR_CONCURRENCY, (subDir) =>
    scanDirectory(subDir, onProgress)
  )
  for (const files of nested) results.push(...files)

  return results
}
