// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { isStoreManaged } from './distribution'

describe('isStoreManaged', () => {
  it('MSIX (Microsoft Store) として動いているときだけ true', () => {
    expect(isStoreManaged(true, true)).toBe(true)
  })

  it('通常の NSIS 版は false', () => {
    expect(isStoreManaged(true, undefined)).toBe(false)
    expect(isStoreManaged(true, false)).toBe(false)
  })

  it('開発中 (未パッケージ) は常に false', () => {
    expect(isStoreManaged(false, true)).toBe(false)
    expect(isStoreManaged(false, undefined)).toBe(false)
  })
})
