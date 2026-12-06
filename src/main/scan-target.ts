import { isAbsolute, relative, resolve, sep } from 'path'

/** Windows は大文字小文字を区別しないので、比較前に揃える */
function comparablePath(path: string): string {
  const resolved = resolve(path)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

/** パスがライブラリの内側 (ライブラリ直下を含む) かどうか */
export function isPathInsideLibrary(target: string, libraryPath: string): boolean {
  const rel = relative(comparablePath(libraryPath), comparablePath(target))
  return rel === '' || (!isAbsolute(rel) && rel !== '..' && !rel.startsWith(`..${sep}`))
}

/**
 * `scan:start` が走査してよいパスを決める。
 * レンダラーから来たパスは、開いているライブラリの内側だけを受け付ける。
 */
export function resolveScanTarget(requested: unknown, libraryPath: string | null): string {
  if (!libraryPath) throw new Error('No library open')
  if (requested === undefined || requested === null || requested === '') return libraryPath
  if (typeof requested !== 'string') throw new Error('Invalid scan path')
  if (!isPathInsideLibrary(requested, libraryPath)) {
    throw new Error('Scan path is outside the current library')
  }
  return requested
}
