import { posix, win32 } from 'path'

/**
 * `media://` の URL から、DB に保存されている形式へ寄せる前のパスを取り出す。
 *
 * POSIX の絶対パス (`media:///tmp/a.png`) は URL の正規化で最初のセグメントが
 * ホストになる (`media://tmp/a.png`)。ホストを無視すると `/tmp` が落ちて 404 になる。
 */
export const mediaPathFromUrl = (url: URL): string => {
  const pathname = decodeURIComponent(url.pathname)
  const host = decodeURIComponent(url.host)

  // Windows のドライブレターはホストに来る (`media://c/images/a.png`)
  if (host && /^[a-zA-Z]:?$/.test(host)) {
    return host + (host.includes(':') ? '' : ':') + (pathname.startsWith('/') ? '' : '/') + pathname
  }

  if (host) return `/${host}${pathname}`

  return pathname
}

/**
 * media:// の URL から取り出したパスを、DB に保存されている形式へ寄せる。
 * URL のホストは小文字化されるため、Windows ではドライブレターを大文字に戻さないと
 * `media://e/...` が DB の `E:\...` と一致せず 403 になる。
 */
export const normalizeMediaFilePath = (
  filePath: string,
  platform: NodeJS.Platform = process.platform
): string => {
  if (platform !== 'win32') return filePath

  // ホスト OS の path ではなく、渡された platform の実装で正規化する
  const pathImpl = platform === 'win32' ? win32 : posix
  let p = filePath
  if (p.startsWith('/') && !p.startsWith('//')) p = p.slice(1)
  p = pathImpl.normalize(p)

  return p.replace(/^([a-z]):/, (_match, drive: string) => `${drive.toUpperCase()}:`)
}
