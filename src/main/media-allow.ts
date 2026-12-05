/**
 * `media://` が返してよいパスの判定。
 *
 * 1 枚表示するたびに DB を引くと重いので、許可したパスだけ覚えておく。
 * ライブラリを切り替えたら `clearAllowedMediaPaths` で捨てる。
 */
import { extname } from 'path'
import { prepare } from './db/statements'

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp'])

const allowed = new Set<string>()

export function isAllowedMediaPath(db: any, filePath: string): boolean {
  if (!IMAGE_EXTENSIONS.has(extname(filePath).toLowerCase())) return false
  if (allowed.has(filePath)) return true
  try {
    if (!prepare(db, 'SELECT 1 FROM images WHERE filepath = ?').get(filePath)) return false
  } catch {
    return false
  }
  allowed.add(filePath)
  return true
}

/** ライブラリ切替時など、DB の中身が変わったら呼ぶ */
export function clearAllowedMediaPaths() {
  allowed.clear()
}
