// @vitest-environment node
import { describe, it, expect, vi } from 'vitest'

import { indexPrompts, type PromptIndexDeps } from './prompt-index'
import type { PromptFields } from './prompt-metadata'

const items = [
  { id: 1, filepath: 'a.png' },
  { id: 2, filepath: 'b.png' },
  { id: 3, filepath: 'c.png' },
]

const emptyFields = (): PromptFields => ({
  prompt: '',
  negative: '',
  model: '',
  seed: '',
  raw: '',
})

const makeDeps = (overrides: Partial<PromptIndexDeps> = {}): PromptIndexDeps => {
  const remaining = [...items]
  return {
    totalUnindexed: () => 3,
    listUnindexed: (limit) => remaining.splice(0, limit),
    readText: async () => ({ parameters: 'a cat\nSteps: 20, Seed: 7' }),
    save: vi.fn(),
    ...overrides,
  }
}

describe('indexPrompts', () => {
  it('バッチに分けて全部索引する', async () => {
    const save = vi.fn()
    const result = await indexPrompts(makeDeps({ batchSize: 2, save }))

    expect(result).toEqual({ indexed: 3, failed: 0, stopped: false })
    expect(save).toHaveBeenCalledTimes(2)
    const firstBatch = save.mock.calls[0][0]
    expect(firstBatch.map((row: any) => row.imageId)).toEqual([1, 2])
    expect(firstBatch[0].fields.prompt).toBe('a cat')
    expect(firstBatch[0].fields.seed).toBe('7')
  })

  it('読めないファイルは空の行でマークし、失敗として数える', async () => {
    const save = vi.fn()
    const result = await indexPrompts(
      makeDeps({
        save,
        readText: async (filepath) => {
          if (filepath === 'b.png') throw new Error('read failed')
          return { parameters: 'ok' }
        },
      })
    )

    expect(result).toMatchObject({ indexed: 2, failed: 1 })
    const saved = save.mock.calls[0][0]
    const failedRow = saved.find((row: any) => row.imageId === 2)
    expect(failedRow.fields).toEqual(emptyFields())
  })

  it('次のバッチは前のバッチの最後の ID より後ろを取る', async () => {
    const cursors: number[] = []
    const all = [...items]

    await indexPrompts(
      makeDeps({
        batchSize: 2,
        listUnindexed: (limit, afterId) => {
          cursors.push(afterId)
          return all.filter((item) => item.id > afterId).slice(0, limit)
        },
      })
    )

    expect(cursors).toEqual([0, 2])
  })

  it('同じ ID の行を何度も試さない (失敗行は次回の実行に任せる)', async () => {
    const readText = vi.fn(async () => {
      throw new Error('read failed')
    })
    const result = await indexPrompts(makeDeps({ batchSize: 2, readText }))

    expect(readText).toHaveBeenCalledTimes(3)
    expect(result).toMatchObject({ indexed: 0, failed: 3, stopped: false })
  })

  it('onProgress は処理済みと総数を伝える', async () => {
    const onProgress = vi.fn()
    await indexPrompts(makeDeps({ onProgress }))

    expect(onProgress).toHaveBeenCalledTimes(3)
    expect(onProgress).toHaveBeenLastCalledWith({ processed: 3, total: 3 })
  })

  it('shouldStop が true になったら次のバッチへ進まない', async () => {
    const save = vi.fn()
    const result = await indexPrompts(
      makeDeps({ batchSize: 2, save, shouldStop: () => save.mock.calls.length > 0 })
    )

    expect(result).toMatchObject({ indexed: 2, stopped: true })
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('未索引が無ければ何もしない', async () => {
    const save = vi.fn()
    const result = await indexPrompts(
      makeDeps({
        totalUnindexed: () => 0,
        listUnindexed: () => [],
        save,
      })
    )

    expect(result).toEqual({ indexed: 0, failed: 0, stopped: false })
    expect(save).not.toHaveBeenCalled()
  })
})
