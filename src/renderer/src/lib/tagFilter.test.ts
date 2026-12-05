import { describe, it, expect } from 'vitest'
import { replaceTagInFilter } from './tagFilter'

describe('replaceTagInFilter', () => {
  const filter = { all: ['cat', 'girl'], any: ['dog'], none: ['bad'] }

  it('すべての条件でタグ名を置き換える', () => {
    expect(replaceTagInFilter(filter, 'cat', 'kitten')).toEqual({
      all: ['kitten', 'girl'],
      any: ['dog'],
      none: ['bad'],
    })
  })

  it('置き換え先が既に同じ条件にあれば重複させない', () => {
    expect(
      replaceTagInFilter({ all: ['cat', 'kitten'], any: [], none: [] }, 'cat', 'kitten')
    ).toEqual({
      all: ['kitten'],
      any: [],
      none: [],
    })
  })

  it('統合で消えたタグは条件から外す (to = null)', () => {
    expect(replaceTagInFilter(filter, 'dog', null)).toEqual({
      all: ['cat', 'girl'],
      any: [],
      none: ['bad'],
    })
  })

  it('関係ないタグはそのまま残る', () => {
    expect(replaceTagInFilter(filter, 'missing', 'x')).toEqual(filter)
  })
})
