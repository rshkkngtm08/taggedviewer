import { describe, it, expect } from 'vitest'
import { mediaUrl } from './media'

describe('mediaUrl', () => {
  it('converts Windows separators and URL-encodes the path', () => {
    expect(mediaUrl('C:\\images\\a b.png')).toBe('media://C:/images/a%20b.png')
  })

  it('appends the thumbnail size query', () => {
    expect(mediaUrl('/images/a.png', 'thumb')).toBe('media:///images/a.png?size=thumb')
  })
})
