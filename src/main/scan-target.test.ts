// @vitest-environment node
import { join, resolve } from 'path'
import { describe, expect, it } from 'vitest'
import { isPathInsideLibrary, resolveScanTarget } from './scan-target'

const ROOT = process.platform === 'win32' ? 'C:\\images\\library' : '/images/library'

describe('isPathInsideLibrary', () => {
  it('ライブラリ直下を受け付ける', () => {
    expect(isPathInsideLibrary(ROOT, ROOT)).toBe(true)
  })

  it('サブディレクトリを受け付ける', () => {
    expect(isPathInsideLibrary(join(ROOT, 'sub'), ROOT)).toBe(true)
  })

  it('名前が前方一致するだけの兄弟ディレクトリは拒否する', () => {
    expect(isPathInsideLibrary(`${ROOT}-old`, ROOT)).toBe(false)
  })

  it('親ディレクトリへ抜けるパスは拒否する', () => {
    expect(isPathInsideLibrary(resolve(ROOT, '..', 'Windows'), ROOT)).toBe(false)
  })

  it('大文字小文字の扱いは OS に従う', () => {
    const other = join(ROOT.toUpperCase(), 'sub')
    expect(isPathInsideLibrary(other, ROOT)).toBe(process.platform === 'win32')
  })
})

describe('resolveScanTarget', () => {
  it('パスが無ければライブラリ直下を返す', () => {
    expect(resolveScanTarget(undefined, ROOT)).toBe(ROOT)
    expect(resolveScanTarget('', ROOT)).toBe(ROOT)
  })

  it('ライブラリが開いていなければ失敗する', () => {
    expect(() => resolveScanTarget(ROOT, null)).toThrow('No library open')
  })

  it('ライブラリ内のパスはそのまま返す', () => {
    const sub = join(ROOT, 'sub')
    expect(resolveScanTarget(sub, ROOT)).toBe(sub)
  })

  it('ライブラリの外のパスは拒否する', () => {
    expect(() => resolveScanTarget(resolve(ROOT, '..', 'Windows'), ROOT)).toThrow(
      'outside the current library'
    )
  })

  it('文字列以外は拒否する', () => {
    expect(() => resolveScanTarget(42, ROOT)).toThrow('Invalid scan path')
  })
})
