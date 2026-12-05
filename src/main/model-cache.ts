/**
 * 推論モデルの取得とロード。
 *
 * ダウンロードは `.part` に書いてから rename するので、途中で落ちても
 * 壊れたモデルを完成品として使わない。ロードは同時に呼ばれても 1 回だけ行う。
 */
import { createWriteStream, renameSync, unlinkSync } from 'fs'
import { get as httpsGet } from 'https'

const REMOVE_QUIETLY = (path: string) => {
  try {
    unlinkSync(path)
  } catch {
    // すでに無ければ何もしない
  }
}

export interface DownloadDeps {
  /** テスト用に https.get を差し替える */
  get?: typeof httpsGet
}

/** URL を `.part` へ落としてから dest へ移す。サイズが足りなければ失敗させる */
export async function downloadToFile(
  urlStr: string,
  dest: string,
  deps: DownloadDeps = {}
): Promise<void> {
  const get = deps.get ?? httpsGet
  const part = `${dest}.part`

  await new Promise<void>((resolve, reject) => {
    const request = get(urlStr, (response) => {
      if ([301, 302, 307, 308].includes(response.statusCode || 0) && response.headers.location) {
        response.resume()
        const targetUrl = new URL(response.headers.location, urlStr).toString()
        downloadToFile(targetUrl, dest, deps).then(resolve).catch(reject)
        return
      }
      if (response.statusCode !== 200) {
        response.resume()
        reject(new Error(`Failed to download ${urlStr}: ${response.statusCode}`))
        return
      }

      const totalSize = parseInt(response.headers['content-length'] || '0', 10)

      const file = createWriteStream(part)
      response.pipe(file)

      file.on('finish', () => {
        const downloadedSize = file.bytesWritten
        file.close(() => {
          if (totalSize > 0 && downloadedSize < totalSize) {
            REMOVE_QUIETLY(part)
            reject(new Error(`Incomplete download: ${downloadedSize}/${totalSize} bytes`))
            return
          }
          try {
            renameSync(part, dest)
            resolve()
          } catch (err) {
            REMOVE_QUIETLY(part)
            reject(err as Error)
          }
        })
      })
      file.on('error', (err) => {
        REMOVE_QUIETLY(part)
        reject(err)
      })
    })

    request.on('error', (err: Error) => {
      REMOVE_QUIETLY(part)
      reject(err)
    })
  })
}

/**
 * 同時に呼ばれても 1 回しかロードしないローダー。
 * 失敗したときは次の呼び出しでやり直す。
 */
export function createModelLoader<T>(load: () => Promise<T>): () => Promise<T> {
  let value: T | null = null
  let pending: Promise<T> | null = null

  return async () => {
    if (value) return value
    if (pending) return pending
    pending = load()
      .then((result) => {
        value = result
        return result
      })
      .finally(() => {
        pending = null
      })
    return pending
  }
}
