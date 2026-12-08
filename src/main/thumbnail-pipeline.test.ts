// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { join } from 'path'

const mocks = vi.hoisted(() => {
  const cache = {
    exists: vi.fn(),
    has: vi.fn(),
    read: vi.fn(),
    write: vi.fn(),
    usage: vi.fn(),
    maybePrune: vi.fn(),
  }
  return {
    cache,
    createThumbnailCache: vi.fn(() => cache),
    createOsThumbnailBuffer: vi.fn(),
    getThumbnailQuality: vi.fn(),
    createThumbnail: vi.fn(),
    disposeService: vi.fn(),
    spawnThumbnailWorker: vi.fn(),
    getFileStamp: vi.fn(),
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

vi.mock('./thumbnail-cache', () => ({
  createThumbnailCache: mocks.createThumbnailCache,
  getFileStamp: mocks.getFileStamp,
}))

import {
  cancelWarmThumbnails,
  disposeThumbnails,
  generateThumbnailBuffer,
  getThumbnailCache,
  loadThumbnail,
  warmImportedThumbnails,
  warmThumbnailFiles,
} from './thumbnail-pipeline'

const osBuffer = Buffer.from('os')
const sharpBuffer = Buffer.from('sharp')

describe('getThumbnailCache', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('userData/thumbnails を root にして 1 つだけ作る', () => {
    const cache = getThumbnailCache()

    expect(mocks.createThumbnailCache).toHaveBeenCalledTimes(1)
    expect(mocks.createThumbnailCache).toHaveBeenCalledWith({
      root: join('/userdata', 'thumbnails'),
      quality: mocks.getThumbnailQuality,
    })
    expect(getThumbnailCache()).toBe(cache)
  })
})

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

describe('loadThumbnail', () => {
  const stamp = { size: 10, mtimeMs: 1_000 }

  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getThumbnailQuality.mockReturnValue('high')
    mocks.createThumbnail.mockResolvedValue(sharpBuffer)
    mocks.cache.read.mockResolvedValue(null)
    mocks.cache.write.mockResolvedValue(undefined)
    mocks.cache.maybePrune.mockResolvedValue({ removed: 0, freedBytes: 0 })
  })

  it('キャッシュにあれば生成しない', async () => {
    mocks.cache.read.mockResolvedValue(osBuffer)

    await expect(loadThumbnail('C:/lib/a.png', stamp)).resolves.toBe(osBuffer)
    expect(mocks.createThumbnail).not.toHaveBeenCalled()
    expect(mocks.cache.read).toHaveBeenCalledWith('C:/lib/a.png', stamp)
  })

  it('同じ画像の同時要求は生成を 1 回にまとめる', async () => {
    let release: ((buffer: Buffer) => void) | null = null
    mocks.createThumbnail.mockImplementation(
      () => new Promise<Buffer>((resolve) => (release = resolve))
    )

    const first = loadThumbnail('C:/lib/a.png', stamp)
    const second = loadThumbnail('C:/lib/a.png', stamp)
    await new Promise((r) => setTimeout(r, 0))
    release!(sharpBuffer)

    await expect(first).resolves.toBe(sharpBuffer)
    await expect(second).resolves.toBe(sharpBuffer)
    expect(mocks.createThumbnail).toHaveBeenCalledTimes(1)
    expect(mocks.cache.write).toHaveBeenCalledTimes(1)
  })

  it('生成したら mtime 付きで保存する', async () => {
    await loadThumbnail('C:/lib/a.png', stamp)

    expect(mocks.cache.write).toHaveBeenCalledWith('C:/lib/a.png', sharpBuffer, stamp)
  })
})

describe('warmImportedThumbnails', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getThumbnailQuality.mockReturnValue('fast')
    mocks.createOsThumbnailBuffer.mockResolvedValue(osBuffer)
    mocks.cache.has.mockReturnValue(false)
    mocks.cache.write.mockResolvedValue(undefined)
    mocks.cache.usage.mockResolvedValue({ totalBytes: 0, maxBytes: 1_000 })
    mocks.getFileStamp.mockResolvedValue({ size: 1, mtimeMs: 1 })
  })

  it('追加された画像だけを温め、キャッシュ済みは飛ばす', async () => {
    mocks.cache.has.mockImplementation(async (path: string) => path === 'cached')

    const result = await warmImportedThumbnails(['cached', 'new'])

    expect(result).toMatchObject({ generated: 1, skipped: 1, failed: 0, stopped: false })
    expect(mocks.createOsThumbnailBuffer).toHaveBeenCalledTimes(1)
    expect(mocks.createOsThumbnailBuffer).toHaveBeenCalledWith('new')
    expect(mocks.cache.write).toHaveBeenCalledWith('new', osBuffer, { size: 1, mtimeMs: 1 })
  })

  it('キャッシュが上限の 8 割以上なら 1 枚も生成しない', async () => {
    mocks.cache.usage.mockResolvedValue({ totalBytes: 800, maxBytes: 1_000 })

    const result = await warmImportedThumbnails(['a', 'b'])

    expect(result).toMatchObject({ generated: 0, skipped: 2, failed: 0 })
    expect(mocks.createOsThumbnailBuffer).not.toHaveBeenCalled()
    expect(mocks.cache.write).not.toHaveBeenCalled()
  })

  it('世代が変わったら (ライブラリ切替) 途中で止める', async () => {
    mocks.createOsThumbnailBuffer.mockImplementation(async (path: string) => {
      if (path === 'a') cancelWarmThumbnails()
      return osBuffer
    })

    const result = await warmImportedThumbnails(['a', 'b', 'c'], 1)

    expect(result.stopped).toBe(true)
    expect(result.generated).toBe(1)
    expect(mocks.cache.write).toHaveBeenCalledTimes(1)
  })
})

describe('warmThumbnailFiles', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getThumbnailQuality.mockReturnValue('fast')
    mocks.createOsThumbnailBuffer.mockResolvedValue(osBuffer)
    mocks.cache.has.mockReturnValue(false)
    mocks.cache.read.mockResolvedValue(null)
    mocks.cache.write.mockResolvedValue(undefined)
    mocks.cache.maybePrune.mockResolvedValue({ removed: 0, freedBytes: 0 })
    mocks.getFileStamp.mockResolvedValue({ size: 1, mtimeMs: 1 })
  })

  // 先読みとオンデマンド生成が同じ画像を別々に作らないこと (1 画面目で二重生成しない)
  const deferredOs = () => {
    const waiters: ((buffer: Buffer) => void)[] = []
    mocks.createOsThumbnailBuffer.mockImplementation(
      () => new Promise<Buffer>((resolve) => waiters.push(resolve))
    )
    return () => waiters.forEach((resolve) => resolve(osBuffer))
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 5))

  it('先読みが生成中の画像をオンデマンドで要求しても、生成は 1 回にまとめる', async () => {
    const release = deferredOs()

    const warming = warmThumbnailFiles(['C:/lib/a.png'])
    await flush()
    const demand = loadThumbnail('C:/lib/a.png', { size: 1, mtimeMs: 1 })
    await flush()
    release()

    await expect(demand).resolves.toBe(osBuffer)
    await expect(warming).resolves.toMatchObject({ generated: 1 })
    expect(mocks.createOsThumbnailBuffer).toHaveBeenCalledTimes(1)
    expect(mocks.cache.write).toHaveBeenCalledTimes(1)
  })

  it('オンデマンドで生成中の画像を先読みしても、生成は 1 回にまとめる', async () => {
    const release = deferredOs()

    const demand = loadThumbnail('C:/lib/a.png', { size: 1, mtimeMs: 1 })
    await flush()
    const warming = warmThumbnailFiles(['C:/lib/a.png'])
    await flush()
    release()

    await expect(demand).resolves.toBe(osBuffer)
    await expect(warming).resolves.toMatchObject({ generated: 1 })
    expect(mocks.createOsThumbnailBuffer).toHaveBeenCalledTimes(1)
    expect(mocks.cache.write).toHaveBeenCalledTimes(1)
  })

  it('生成したサムネイルをキャッシュへ書き、キャッシュ済みは飛ばす', async () => {
    mocks.cache.has.mockImplementation(async (path: string) => path === 'cached')

    const result = await warmThumbnailFiles(['cached', 'new'])

    expect(result).toMatchObject({ generated: 1, skipped: 1, failed: 0, stopped: false })
    expect(mocks.createOsThumbnailBuffer).toHaveBeenCalledTimes(1)
    expect(mocks.createOsThumbnailBuffer).toHaveBeenCalledWith('new')
    expect(mocks.cache.write).toHaveBeenCalledWith('new', osBuffer, { size: 1, mtimeMs: 1 })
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
