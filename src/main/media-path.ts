import { normalize } from 'path'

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

  let p = filePath
  if (p.startsWith('/') && !p.startsWith('//')) p = p.slice(1)
  p = normalize(p)

  return p.replace(/^([a-z]):/, (_match, drive: string) => `${drive.toUpperCase()}:`)
}
