// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const state = vi.hoisted(() => ({ get: vi.fn() }))

import { clearAllowedMediaPaths, isAllowedMediaPath } from './media-allow'

const fakeDb = {
  prepare: () => ({ get: state.get }),
} as any

describe('isAllowedMediaPath', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    clearAllowedMediaPaths()
  })

  it('登録済みのパスは 2 回目以降 DB を引かない', () => {
    state.get.mockReturnValue({ 1: 1 })

    expect(isAllowedMediaPath(fakeDb, 'E:/images/a.png')).toBe(true)
    expect(isAllowedMediaPath(fakeDb, 'E:/images/a.png')).toBe(true)
    expect(state.get).toHaveBeenCalledTimes(1)
  })

  it('未登録のパスは毎回確かめる (あとから登録されることがある)', () => {
    state.get.mockReturnValue(undefined)
    expect(isAllowedMediaPath(fakeDb, 'E:/images/a.png')).toBe(false)

    state.get.mockReturnValue({ 1: 1 })
    expect(isAllowedMediaPath(fakeDb, 'E:/images/a.png')).toBe(true)
    expect(state.get).toHaveBeenCalledTimes(2)
  })

  it('画像以外の拡張子は DB を引かずに拒否する', () => {
    expect(isAllowedMediaPath(fakeDb, 'E:/images/a.txt')).toBe(false)
    expect(state.get).not.toHaveBeenCalled()
  })

  it('ライブラリ切替でキャッシュを捨てる', () => {
    state.get.mockReturnValue({ 1: 1 })
    isAllowedMediaPath(fakeDb, 'E:/images/a.png')

    clearAllowedMediaPaths()
    isAllowedMediaPath(fakeDb, 'E:/images/a.png')

    expect(state.get).toHaveBeenCalledTimes(2)
  })
})
