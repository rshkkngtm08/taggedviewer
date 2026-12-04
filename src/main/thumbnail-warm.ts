/**
 * サムネイルの先読み。
 *
 * 表示範囲の先を温めておくと、スクロールして初めて見える画像もキャッシュから返る。
 * 生成は写真 1 枚 30〜40 ms かかるので、同時実行数を絞って UI を圧迫しないようにする。
 */

export interface WarmThumbnailsOptions {
  concurrency?: number
  /** 1 枚分を生成してキャッシュに書く */
  generate: (filePath: string) => Promise<void>
  /** 既にキャッシュがあるか。判定に失敗したら生成する */
  isCached?: (filePath: string) => Promise<boolean>
  /** ライブラリ切替などで打ち切る */
  shouldStop?: () => boolean
  onError?: (filePath: string, error: unknown) => void
}

export interface WarmThumbnailsResult {
  generated: number
  skipped: number
  failed: number
  stopped: boolean
}

export const DEFAULT_WARM_CONCURRENCY = 4

export async function warmThumbnails(
  filePaths: string[],
  options: WarmThumbnailsOptions
): Promise<WarmThumbnailsResult> {
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_WARM_CONCURRENCY)
  const queue = [
    ...new Set(filePaths.filter((path) => typeof path === 'string' && path.length > 0)),
  ]
  const result: WarmThumbnailsResult = { generated: 0, skipped: 0, failed: 0, stopped: false }
  if (queue.length === 0) return result

  let cursor = 0

  const worker = async () => {
    while (cursor < queue.length) {
      if (options.shouldStop?.()) {
        result.stopped = true
        return
      }
      const filePath = queue[cursor++]

      if (options.isCached) {
        try {
          if (await options.isCached(filePath)) {
            result.skipped++
            continue
          }
        } catch {
          // 判定できないときは生成に倒す
        }
      }

      try {
        await options.generate(filePath)
        result.generated++
      } catch (error) {
        result.failed++
        options.onError?.(filePath, error)
      }
    }
  }

  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, () => worker())
  await Promise.all(workers)

  if (result.stopped) {
    const untouched = queue.length - (result.generated + result.failed + result.skipped)
    if (untouched > 0) result.skipped += untouched
  }
  return result
}
