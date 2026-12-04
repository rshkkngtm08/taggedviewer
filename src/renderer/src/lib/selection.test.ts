import { describe, it, expect } from 'vitest'

import { toggleSelection, rangeSelection } from './selection'

describe('toggleSelection', () => {
  it('未選択なら追加する', () => {
    expect(toggleSelection([], 5)).toEqual([5])
    expect(toggleSelection([1, 2], 5)).toEqual([1, 2, 5])
  })

  it('選択済みなら外す', () => {
    expect(toggleSelection([1, 5, 9], 5)).toEqual([1, 9])
  })

  it('元の配列を書き換えない', () => {
    const selected = [1, 2]
    toggleSelection(selected, 3)
    expect(selected).toEqual([1, 2])
  })
})

describe('rangeSelection', () => {
  const ids = [10, 20, 30, 40, 50]

  it('開始から終了までを含める', () => {
    expect(rangeSelection([], ids, 1, 3)).toEqual([20, 30, 40])
  })

  it('逆向きの範囲も同じ結果になる', () => {
    expect(rangeSelection([], ids, 3, 1)).toEqual([20, 30, 40])
  })

  it('開始と終了が同じなら 1 枚', () => {
    expect(rangeSelection([], ids, 2, 2)).toEqual([30])
  })

  it('既存の選択は残す', () => {
    expect(rangeSelection([10], ids, 2, 3)).toEqual([10, 30, 40])
  })

  it('範囲外の添字は無視する', () => {
    expect(rangeSelection([], ids, -2, 1)).toEqual([10, 20])
    expect(rangeSelection([], ids, 3, 99)).toEqual([40, 50])
  })

  it('重複しないよう並べて返す', () => {
    expect(rangeSelection([30, 10], ids, 0, 2)).toEqual([10, 20, 30])
  })

  it('空の一覧なら空', () => {
    expect(rangeSelection([], [], 0, 3)).toEqual([])
  })
})
