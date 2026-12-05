import { describe, it, expect } from 'vitest'
import { mediaUrl } from './media'

describe('mediaUrl', () => {
  it('converts Windows separators and URL-encodes the path', () => {
    expect(mediaUrl('C:\\images\\a b.png')).toBe('media://C:/images/a%20b.png')
  })

  it('encodes # and % so they do not break the URL', () => {
    expect(mediaUrl('C:\\images\\a#1.png')).toBe('media://C:/images/a%231.png')
    expect(mediaUrl('C:\\images\\50%.png')).toBe('media://C:/images/50%25.png')
  })

  it('encodes each path segment but keeps the drive colon', () => {
    expect(mediaUrl('C:\\images\\a b.png', 'thumb')).toBe('media://C:/images/a%20b.png?size=thumb')
  })

  it('appends the thumbnail size query', () => {
    expect(mediaUrl('/images/a.png', 'thumb')).toBe('media:///images/a.png?size=thumb')
  })
})
