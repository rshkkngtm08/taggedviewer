// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { createLimiter } from './limiter'

const tick = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms))

describe('createLimiter', () => {
  it('同時実行数を超えない', async () => {
    const run = createLimiter(2)
    let active = 0
    let peak = 0

    await Promise.all(
      Array.from({ length: 8 }, () =>
        run(async () => {
          active++
          peak = Math.max(peak, active)
          await tick()
          active--
        })
      )
    )

    expect(peak).toBe(2)
  })

  it('すべての処理を実行する', async () => {
    const run = createLimiter(3)
    const done: number[] = []

    await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        run(async () => {
          await tick(1)
          done.push(i)
        })
      )
    )

    expect(done.sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  })

  it('失敗しても枠を返し、次の処理を止めない', async () => {
    const run = createLimiter(1)

    await expect(
      run(async () => {
        throw new Error('boom')
      })
    ).rejects.toThrow('boom')

    await expect(run(async () => 'ok')).resolves.toBe('ok')
  })
})
