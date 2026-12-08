// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, utimes, stat } from 'fs/promises'
import { join, sep } from 'path'
import { tmpdir } from 'os'

import { thumbnailCachePath, selectEvictions, createThumbnailCache } from './thumbnail-cache'

describe('thumbnailCachePath', () => {
  it('同じパスからは同じキャッシュ先を返す', () => {
    const a = thumbnailCachePath('C:/cache', 'E:/images/a.png')
    const b = thumbnailCachePath('C:/cache', 'E:/images/a.png')
    expect(a).toBe(b)
    expect(a.endsWith('.jpg')).toBe(true)
  })

  it('パスが違えばキャッシュ先も違う', () => {
    const a = thumbnailCachePath('C:/cache', 'E:/images/a.png')
    const b = thumbnailCachePath('C:/cache', 'E:/images/b.png')
    expect(a).not.toBe(b)
  })

  it('サイズか mtime が変われば別のキャッシュ先になる', () => {
    const before = thumbnailCachePath('C:/cache', 'E:/images/a.png', { size: 10, mtimeMs: 1 })
    const resized = thumbnailCachePath('C:/cache', 'E:/images/a.png', { size: 11, mtimeMs: 1 })
    const touched = thumbnailCachePath('C:/cache', 'E:/images/a.png', { size: 10, mtimeMs: 2 })

    expect(resized).not.toBe(before)
    expect(touched).not.toBe(before)
  })

  it('2 文字のサブディレクトリに分けて置く', () => {
    const cachePath = thumbnailCachePath('root', 'E:/images/a.png')
    const relative = cachePath.slice('root'.length + 1).split(sep)
    expect(relative).toHaveLength(2)
    expect(relative[0]).toHaveLength(2)
    expect(relative[1].endsWith('.jpg')).toBe(true)
  })
})

describe('selectEvictions', () => {
  const entry = (path: string, size: number, mtimeMs: number) => ({ path, size, mtimeMs })

  it('合計が上限以下なら何も消さない', () => {
    const entries = [entry('a', 10, 1), entry('b', 10, 2)]
    expect(selectEvictions(entries, 20)).toEqual([])
    expect(selectEvictions(entries, 100)).toEqual([])
  })

  it('古い順に、上限に収まるまで選ぶ', () => {
    const entries = [entry('new', 10, 30), entry('old', 10, 10), entry('mid', 10, 20)]
    // 合計 30。25 までなら 1 枚消せば足りる
    expect(selectEvictions(entries, 25).map((e) => e.path)).toEqual(['old'])
    // 10 までは 2 枚消す
    expect(selectEvictions(entries, 10).map((e) => e.path)).toEqual(['old', 'mid'])
  })

  it('1 枚で上限を超える場合はその 1 枚だけ消す', () => {
    const entries = [entry('huge', 100, 10), entry('small', 1, 20)]
    expect(selectEvictions(entries, 10).map((e) => e.path)).toEqual(['huge'])
  })

  it('空なら空', () => {
    expect(selectEvictions([], 0)).toEqual([])
  })

  it('元の配列を並べ替えない', () => {
    const entries = [entry('new', 10, 30), entry('old', 10, 10)]
    selectEvictions(entries, 10)
    expect(entries.map((e) => e.path)).toEqual(['new', 'old'])
  })
})

describe('createThumbnailCache', () => {
  let root: string

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'taggedviewer-thumb-cache-'))
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  const existsOnDisk = async (path: string) => {
    try {
      await stat(path)
      return true
    } catch {
      return false
    }
  }

  const cacheFile = async (cacheRoot: string, name: string, size: number) => {
    const path = thumbnailCachePath(cacheRoot, name)
    await mkdir(join(path, '..'), { recursive: true })
    await writeFile(path, Buffer.alloc(size, 1))
    return path
  }

  it('書いたものを読み出せる', async () => {
    const cache = createThumbnailCache({ root })
    await cache.write('E:/images/a.png', Buffer.from('jpeg'))
    await expect(cache.read('E:/images/a.png')).resolves.toEqual(Buffer.from('jpeg'))
  })

  it('未生成なら null を返し、ファイルを作らない', async () => {
    const cache = createThumbnailCache({ root })
    await expect(cache.read('E:/images/none.png')).resolves.toBeNull()
    await expect(cache.exists('E:/images/none.png')).resolves.toBe(false)
  })

  it('読み出すと mtime が更新され、残る対象になる', async () => {
    const cache = createThumbnailCache({ root })
    await cache.write('E:/images/old.png', Buffer.from('a'))
    const path = thumbnailCachePath(root, 'E:/images/old.png')
    const past = new Date(Date.now() - 60_000)
    await utimes(path, past, past)

    await cache.read('E:/images/old.png')
    const stats = await stat(path)
    expect(stats.mtimeMs).toBeGreaterThan(past.getTime() + 1_000)
  })

  it('prune は上限を超えた古いファイルから消す', async () => {
    const cache = createThumbnailCache({ root, maxBytes: 2500 })
    const paths: string[] = []
    for (const name of ['a', 'b', 'c']) {
      paths.push(await cacheFile(root, name, 1000))
    }
    const past = new Date(Date.now() - 120_000)
    const recent = new Date(Date.now() - 60_000)
    await utimes(paths[0], past, past)
    await utimes(paths[1], recent, recent)

    const result = await cache.prune()
    expect(result.removed).toBe(1)
    expect(result.freedBytes).toBe(1000)
    await expect(existsOnDisk(paths[0])).resolves.toBe(false)
    await expect(existsOnDisk(paths[1])).resolves.toBe(true)
    await expect(existsOnDisk(paths[2])).resolves.toBe(true)
  })

  it('上限以下なら prune は何もしない', async () => {
    const cache = createThumbnailCache({ root, maxBytes: 10_000 })
    await cacheFile(root, 'a', 1000)
    await expect(cache.prune()).resolves.toEqual({ removed: 0, freedBytes: 0 })
  })

  it('maybePrune は同じ間隔のうちは 1 回しか走らない', async () => {
    let now = 1_000_000
    const cache = createThumbnailCache({ root, maxBytes: 10, now: () => now })
    await cacheFile(root, 'a', 100)

    await cache.maybePrune()
    await expect(existsOnDisk(thumbnailCachePath(root, 'a'))).resolves.toBe(false)

    await cacheFile(root, 'b', 100)
    now += 1_000
    await cache.maybePrune()
    await expect(existsOnDisk(thumbnailCachePath(root, 'b'))).resolves.toBe(true)

    now += 10 * 60 * 1000
    await cache.maybePrune()
    await expect(existsOnDisk(thumbnailCachePath(root, 'b'))).resolves.toBe(false)
  })

  it('mtime が変わった画像は古いサムネイルを返さない', async () => {
    const cache = createThumbnailCache({ root })
    const old = { size: 10, mtimeMs: 1_000 }
    const fresh = { size: 10, mtimeMs: 2_000 }
    await cache.write('E:/images/a.png', Buffer.from('old'), old)

    await expect(cache.read('E:/images/a.png', fresh)).resolves.toBeNull()
    await expect(cache.read('E:/images/a.png', old)).resolves.toEqual(Buffer.from('old'))
  })

  it('書き込みは一時ファイルを残さない (途中の JPEG を読ませない)', async () => {
    const cache = createThumbnailCache({ root })
    await cache.write('E:/images/a.png', Buffer.from('jpeg'))

    const path = thumbnailCachePath(root, 'E:/images/a.png')
    const entries = await readdir(join(path, '..'))
    expect(entries).toEqual([path.slice(path.lastIndexOf(sep) + 1)])
  })

  it('品質設定が違えば別のキャッシュになり、互いに上書きしない', async () => {
    const fast = createThumbnailCache({ root, quality: () => 'fast' })
    const high = createThumbnailCache({ root, quality: () => 'high' })
    await fast.write('E:/images/a.png', Buffer.from('fast'))
    await high.write('E:/images/a.png', Buffer.from('high'))

    await expect(fast.read('E:/images/a.png')).resolves.toEqual(Buffer.from('fast'))
    await expect(high.read('E:/images/a.png')).resolves.toEqual(Buffer.from('high'))
    expect(thumbnailCachePath(root, 'E:/images/a.png', undefined, 'high')).not.toBe(
      thumbnailCachePath(root, 'E:/images/a.png', undefined, 'fast')
    )
  })

  it('usage は合計サイズと上限を返す', async () => {
    const cache = createThumbnailCache({ root, maxBytes: 10_000 })
    await cacheFile(root, 'a', 1000)
    await cacheFile(root, 'b', 500)

    await expect(cache.usage()).resolves.toEqual({ totalBytes: 1500, maxBytes: 10_000 })
  })

  it('書き込み時に mkdir する', async () => {
    const cache = createThumbnailCache({ root: join(root, 'nested', 'cache') })
    await cache.write('E:/images/a.png', Buffer.from('x'))
    const buffer = await readFile(
      thumbnailCachePath(join(root, 'nested', 'cache'), 'E:/images/a.png')
    )
    expect(buffer.toString()).toBe('x')
  })
})
