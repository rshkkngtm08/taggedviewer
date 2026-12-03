import { describe, it, expect, vi, beforeEach, beforeAll, afterEach } from 'vitest'
import sharp from 'sharp'

const createThumbnailFromPath = vi.fn()

vi.mock('electron', () => ({
  nativeImage: {
    createThumbnailFromPath: (...args: unknown[]) => createThumbnailFromPath(...args),
  },
}))

import {
  createOsThumbnailBuffer,
  getThumbnailQuality,
  OS_THUMB_SIZE,
  setThumbnailQuality,
} from '../src/main/thumbnail-os'

let realJpeg: Buffer

const fakeImage = (options: { empty?: boolean; jpeg?: Buffer } = {}) => ({
  isEmpty: () => options.empty ?? false,
  toJPEG: vi.fn(() => options.jpeg ?? realJpeg),
})

describe('createOsThumbnailBuffer', () => {
  const originalPlatform = process.platform

  const setPlatform = (platform: NodeJS.Platform) => {
    Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  }

  beforeAll(async () => {
    // アンシャープが効くよう、細かい縞模様の画像にする
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="192" height="256">
      ${Array.from({ length: 32 }, (_, i) => `<rect x="0" y="${i * 8}" width="192" height="4" fill="#202020"/>`).join('')}
      ${Array.from({ length: 32 }, (_, i) => `<rect x="0" y="${i * 8 + 4}" width="192" height="4" fill="#e0e0e0"/>`).join('')}
    </svg>`
    realJpeg = await sharp(Buffer.from(svg)).jpeg({ quality: 80 }).toBuffer()
  })

  beforeEach(() => {
    createThumbnailFromPath.mockReset()
    setPlatform('win32')
  })

  afterEach(() => {
    setPlatform(originalPlatform)
  })

  it('OS のサムネイルを指定サイズで要求し、アンシャープした JPEG を返す', async () => {
    const image = fakeImage()
    createThumbnailFromPath.mockResolvedValue(image)

    const buffer = await createOsThumbnailBuffer('/lib/a.png')

    expect(createThumbnailFromPath).toHaveBeenCalledWith('/lib/a.png', {
      width: OS_THUMB_SIZE,
      height: OS_THUMB_SIZE,
    })
    expect(image.toJPEG).toHaveBeenCalledWith(80)

    // 元の大きさを保った JPEG を返す (アンシャープは色を変えない)
    const meta = await sharp(buffer!).metadata()
    expect(meta.format).toBe('jpeg')
    expect(meta.width).toBe(192)
    expect(meta.height).toBe(256)
    expect(buffer!.equals(realJpeg)).toBe(false)
  })

  it('OS が空のサムネイルを返したら null (呼び出し側が sharp に任せる)', async () => {
    createThumbnailFromPath.mockResolvedValue(fakeImage({ empty: true }))

    await expect(createOsThumbnailBuffer('/lib/broken.png')).resolves.toBeNull()
  })

  it('OS の生成が失敗したら例外を投げず null を返す', async () => {
    createThumbnailFromPath.mockRejectedValue(new Error('thumbnail failed'))

    await expect(createOsThumbnailBuffer('/lib/broken.png')).resolves.toBeNull()
  })

  it('OS が壊れた JPEG を返したら null', async () => {
    createThumbnailFromPath.mockResolvedValue(fakeImage({ jpeg: Buffer.from('not-a-jpeg') }))

    await expect(createOsThumbnailBuffer('/lib/broken.png')).resolves.toBeNull()
  })

  it('Windows / macOS 以外では OS を呼ばず null を返す', async () => {
    setPlatform('linux')

    await expect(createOsThumbnailBuffer('/lib/a.png')).resolves.toBeNull()
    expect(createThumbnailFromPath).not.toHaveBeenCalled()
  })
})

describe('サムネイル生成の方針', () => {
  afterEach(() => {
    setThumbnailQuality('fast')
  })

  it('既定は高速生成 (fast)', () => {
    expect(getThumbnailQuality()).toBe('fast')
  })

  it('高画質 (high) と高速 (fast) を切り替えられる', () => {
    setThumbnailQuality('high')
    expect(getThumbnailQuality()).toBe('high')

    setThumbnailQuality('fast')
    expect(getThumbnailQuality()).toBe('fast')
  })
})
