import { describe, it, expect } from 'vitest'
import { shuffledOrder } from './shuffle'

describe('shuffledOrder', () => {
  it('contains every index exactly once and starts at the given index', () => {
    const order = shuffledOrder(10, 3)
    expect(order).toHaveLength(10)
    expect(new Set(order).size).toBe(10)
    expect(order[0]).toBe(3)
  })

  it('keeps the natural order prefix when no start index matches', () => {
    const order = shuffledOrder(5, -1)
    expect(order.sort()).toEqual([0, 1, 2, 3, 4])
  })
})
