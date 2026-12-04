// @vitest-environment node
import { describe, it, expect } from 'vitest'

import { buildFtsQuery } from './prompt-search'

describe('buildFtsQuery', () => {
  it('空白で区切った語を AND でつなぐ', () => {
    expect(buildFtsQuery('blue hair')).toBe('"blue" AND "hair"')
  })

  it('カンマ区切りも語として扱う', () => {
    expect(buildFtsQuery('blue, hair')).toBe('"blue" AND "hair"')
  })

  it('前後の空白と連続する区切りは無視する', () => {
    expect(buildFtsQuery('  blue   hair , ')).toBe('"blue" AND "hair"')
  })

  it('空なら null', () => {
    expect(buildFtsQuery('')).toBeNull()
    expect(buildFtsQuery('   ')).toBeNull()
    expect(buildFtsQuery(' , , ')).toBeNull()
  })

  it('引用符は二重化して構文を壊さない', () => {
    expect(buildFtsQuery('a"b')).toBe('"a""b"')
  })

  it('記号だけの語は捨てる (FTS の構文エラーを避ける)', () => {
    expect(buildFtsQuery('*')).toBeNull()
    expect(buildFtsQuery('blue * hair')).toBe('"blue" AND "hair"')
  })

  it('記号を含む語はそのまま残す', () => {
    expect(buildFtsQuery('dpm++')).toBe('"dpm++"')
  })
})
