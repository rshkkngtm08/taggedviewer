import { describe, it, expect } from 'vitest'
import { resolveProgressPhase } from './progress'

describe('resolveProgressPhase', () => {
  it('phase が付いていればそれを使う (開始直後のタグ付けイベント)', () => {
    expect(resolveProgressPhase({ phase: 'tagging' })).toBe('tagging')
  })

  it('phase がなければ image の有無で判定する', () => {
    expect(resolveProgressPhase({ image: { id: 1 } })).toBe('tagging')
    expect(resolveProgressPhase({})).toBe('scanning')
  })
})
