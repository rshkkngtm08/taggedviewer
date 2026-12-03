// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { normalizeMediaFilePath } from './media-path'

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
