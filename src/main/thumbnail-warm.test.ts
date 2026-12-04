// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'

import { warmThumbnails } from './thumbnail-warm'

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe('warmThumbnails', () => {
  it('重複したパスは 1 回だけ生成する', async () => {
    const generated: string[] = []
    const result = await warmThumbnails(['a', 'a', 'b'], {
      generate: async (path) => {
        generated.push(path)
      },
    })

    expect(generated).toEqual(['a', 'b'])
    expect(result).toEqual({ generated: 2, skipped: 0, failed: 0, stopped: false })
  })

  it('空の入力では何もしない', async () => {
    const generate = vi.fn()
    await expect(warmThumbnails([], { generate })).resolves.toEqual({
      generated: 0,
      skipped: 0,
      failed: 0,
      stopped: false,
    })
    expect(generate).not.toHaveBeenCalled()
  })

  it('キャッシュ済みは生成せずに数える', async () => {
    const generate = vi.fn(async () => {})
    const result = await warmThumbnails(['cached', 'new'], {
      generate,
      isCached: async (path) => path === 'cached',
    })

    expect(generate).toHaveBeenCalledTimes(1)
    expect(generate).toHaveBeenCalledWith('new')
    expect(result).toMatchObject({ generated: 1, skipped: 1 })
  })

  it('同時実行数 (既定 4) を超えない', async () => {
    let active = 0
    let maxActive = 0
    await warmThumbnails(
      Array.from({ length: 12 }, (_, i) => `img-${i}`),
      {
        generate: async () => {
          active++
          maxActive = Math.max(maxActive, active)
          await delay(5)
          active--
        },
      }
    )

    expect(maxActive).toBeGreaterThan(1)
    expect(maxActive).toBeLessThanOrEqual(4)
  })

  it('同時実行数を指定できる', async () => {
    let active = 0
    let maxActive = 0
    await warmThumbnails(
      Array.from({ length: 6 }, (_, i) => `img-${i}`),
      {
        concurrency: 2,
        generate: async () => {
          active++
          maxActive = Math.max(maxActive, active)
          await delay(5)
          active--
        },
      }
    )

    expect(maxActive).toBe(2)
  })

  it('1 枚失敗しても残りを続け、失敗数を返す', async () => {
    const onError = vi.fn()
    const result = await warmThumbnails(['ok1', 'bad', 'ok2'], {
      generate: async (path) => {
        if (path === 'bad') throw new Error('decode failed')
      },
      onError,
    })

    expect(result).toMatchObject({ generated: 2, failed: 1 })
    expect(onError).toHaveBeenCalledTimes(1)
    expect((onError.mock.calls[0][1] as Error).message).toBe('decode failed')
  })

  it('shouldStop が true になったら残りを生成しない', async () => {
    let stop = false
    const generated: string[] = []
    const result = await warmThumbnails(['a', 'b', 'c', 'd'], {
      concurrency: 1,
      generate: async (path) => {
        generated.push(path)
        stop = true
      },
      shouldStop: () => stop,
    })

    expect(generated).toEqual(['a'])
    expect(result).toMatchObject({ generated: 1, skipped: 3, stopped: true })
  })

  it('isCached が失敗しても生成側へ倒す', async () => {
    const generate = vi.fn(async () => {})
    await warmThumbnails(['a'], {
      generate,
      isCached: async () => {
        throw new Error('stat failed')
      },
    })
    expect(generate).toHaveBeenCalledWith('a')
  })
})
