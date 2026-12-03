// @vitest-environment node
import { describe, it, expect } from 'vitest'
import sharp from 'sharp'
import { join } from 'path'
import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { createThumbnailBuffer, THUMB_SIZE } from '../src/main/thumbnail'

describe('createThumbnailBuffer', () => {
  it('makes a square 256 px JPEG from a larger image', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'tv-thumb-'))
    const src = join(dir, 'wide.png')
    try {
      await sharp({
        create: {
          width: 900,
          height: 300,
          channels: 3,
          background: { r: 20, g: 40, b: 80 },
        },
      })
        .png()
        .toFile(src)

      const buffer = await createThumbnailBuffer(src)

      // JPEG の SOI マーカー
      expect(buffer[0]).toBe(0xff)
      expect(buffer[1]).toBe(0xd8)

      const meta = await sharp(buffer).metadata()
      expect(meta.format).toBe('jpeg')
      expect(meta.width).toBe(THUMB_SIZE)
      expect(meta.height).toBe(THUMB_SIZE)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
