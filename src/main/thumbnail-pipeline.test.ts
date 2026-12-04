// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { join } from 'path'

const mocks = vi.hoisted(() => {
  const cache = {
    exists: vi.fn(),
    write: vi.fn(),
  }
  return {
    cache,
    createThumbnailCache: vi.fn(() => cache),
    createOsThumbnailBuffer: vi.fn(),
    getThumbnailQuality: vi.fn(),
    createThumbnail: vi.fn(),
    disposeService: vi.fn(),
    spawnThumbnailWorker: vi.fn(),
  }
})

vi.mock('electron', () => ({ app: { getPath: () => '/userdata' } }))

vi.mock('./thumbnail-worker-host', () => ({ spawnThumbnailWorker: mocks.spawnThumbnailWorker }))

vi.mock('./thumbnail-service', () => ({
  ThumbnailService: class {
    createThumbnail = mocks.createThumbnail
    dispose = mocks.disposeService
  },
}))

vi.mock('./thumbnail-os', () => ({
  createOsThumbnailBuffer: mocks.createOsThumbnailBuffer,
  getThumbnailQuality: mocks.getThumbnailQuality,
}))

vi.mock('./thumbnail-cache', () => ({ createThumbnailCache: mocks.createThumbnailCache }))

import {
  disposeThumbnails,
  generateThumbnailBuffer,
  getThumbnailCache,
  warmThumbnailFiles,
} from './thumbnail-pipeline'

const osBuffer = Buffer.from('os')
const sharpBuffer = Buffer.from('sharp')

describe('generateThumbnailBuffer', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getThumbnailQuality.mockReturnValue('fast')
    mocks.createOsThumbnailBuffer.mockResolvedValue(null)
    mocks.createThumbnail.mockResolvedValue(sharpBuffer)
  })

  it('fast では OS のサムネイルをそのまま返し、ワーカーを使わない', async () => {
    mocks.createOsThumbnailBuffer.mockResolvedValue(osBuffer)

    await expect(generateThumbnailBuffer('C:/lib/a.png')).resolves.toBe(osBuffer)
    expect(mocks.createThumbnail).not.toHaveBeenCalled()
  })

  it('OS が生成できなければワーカー (sharp) に倒す', async () => {
    await expect(generateThumbnailBuffer('C:/lib/a.png')).resolves.toBe(sharpBuffer)
    expect(mocks.createOsThumbnailBuffer).toHaveBeenCalledWith('C:/lib/a.png')
    expect(mocks.createThumbnail).toHaveBeenCalledWith('C:/lib/a.png')
  })

  it('high は OS を試さずワーカーで生成する', async () => {
    mocks.getThumbnailQuality.mockReturnValue('high')

    await expect(generateThumbnailBuffer('C:/lib/a.png')).resolves.toBe(sharpBuffer)
    expect(mocks.createOsThumbnailBuffer).not.toHaveBeenCalled()
    expect(mocks.createThumbnail).toHaveBeenCalledTimes(1)
  })
})

describe('getThumbnailCache', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('userData/thumbnails を root にして 1 つだけ作る', () => {
    const cache = getThumbnailCache()

    expect(mocks.createThumbnailCache).toHaveBeenCalledTimes(1)
    expect(mocks.createThumbnailCache).toHaveBeenCalledWith({
      root: join('/userdata', 'thumbnails'),
    })
    expect(getThumbnailCache()).toBe(cache)
  })
})

describe('warmThumbnailFiles', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getThumbnailQuality.mockReturnValue('fast')
    mocks.createOsThumbnailBuffer.mockResolvedValue(osBuffer)
    mocks.cache.exists.mockReturnValue(false)
    mocks.cache.write.mockResolvedValue(undefined)
  })

  it('生成したサムネイルをキャッシュへ書き、キャッシュ済みは飛ばす', async () => {
    mocks.cache.exists.mockImplementation((path: string) => path === 'cached')

    const result = await warmThumbnailFiles(['cached', 'new'])

    expect(result).toMatchObject({ generated: 1, skipped: 1, failed: 0, stopped: false })
    expect(mocks.createOsThumbnailBuffer).toHaveBeenCalledTimes(1)
    expect(mocks.createOsThumbnailBuffer).toHaveBeenCalledWith('new')
    expect(mocks.cache.write).toHaveBeenCalledWith('new', osBuffer)
  })

  it('1 枚失敗しても残りを温め、失敗数を返す', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.createOsThumbnailBuffer.mockImplementation(async (path: string) => {
      if (path === 'bad') throw new Error('decode failed')
      return osBuffer
    })

    const result = await warmThumbnailFiles(['bad', 'ok'])

    expect(result).toMatchObject({ generated: 1, failed: 1, stopped: false })
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  // disposeThumbnails はモジュール単位で効き続けるため、このファイルの最後に置く
  it('dispose 後は先読みを止め、サービスも破棄する', async () => {
    disposeThumbnails()

    const result = await warmThumbnailFiles(['a', 'b'])

    expect(mocks.disposeService).toHaveBeenCalledTimes(1)
    expect(result).toMatchObject({ generated: 0, stopped: true })
    expect(mocks.cache.write).not.toHaveBeenCalled()
  })
})
