// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { mediaPathFromUrl, normalizeMediaFilePath } from './media-path'

describe('normalizeMediaFilePath', () => {
  it('restores the drive letter that the URL host lowercased', () => {
    expect(normalizeMediaFilePath('e:/x/images/a.png', 'win32')).toBe('E:\\x\\images\\a.png')
    expect(normalizeMediaFilePath('E:/x/images/a.png', 'win32')).toBe('E:\\x\\images\\a.png')
  })

  it('keeps an already normalized Windows path as-is', () => {
    expect(normalizeMediaFilePath('E:\\x\\images\\a.png', 'win32')).toBe('E:\\x\\images\\a.png')
  })

  it('does not touch paths on other platforms', () => {
    expect(normalizeMediaFilePath('/home/me/a.png', 'linux')).toBe('/home/me/a.png')
  })
})

describe('mediaPathFromUrl', () => {
  it('keeps the drive letter in the host for Windows paths', () => {
    expect(mediaPathFromUrl(new URL('media://c/images/a.png'))).toBe('c:/images/a.png')
    expect(mediaPathFromUrl(new URL('media:///C:/images/a.png'))).toBe('/C:/images/a.png')
  })

  it('rebuilds a POSIX absolute path whose first segment became the host', () => {
    // Chromium は media:///tmp/a.png を host=tmp, pathname=/a.png に正規化する
    expect(mediaPathFromUrl(new URL('media://tmp/lib/a.png'))).toBe('/tmp/lib/a.png')
  })

  it('uses the pathname when there is no host', () => {
    expect(mediaPathFromUrl(new URL('media:///tmp/lib/a.png'))).toBe('/tmp/lib/a.png')
  })
})
