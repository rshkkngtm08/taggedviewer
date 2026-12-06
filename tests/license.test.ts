// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// ライセンスの表記 (package.json / README) と LICENSE の実体が揃っているかを見る。
// LICENSE が無いまま MIT と名乗っていた時期があったので、テストで固定する。

const root = new URL('../', import.meta.url)

const readText = (file: string): string => readFileSync(new URL(file, root), 'utf8')

describe('ライセンス', () => {
  it('package.json の license と LICENSE ファイルが一致する', () => {
    const pkg = JSON.parse(readText('package.json')) as { license: string }
    const license = readText('LICENSE')

    expect(pkg.license).toBe('MIT')
    expect(license).toContain('MIT License')
    expect(license).toContain('Permission is hereby granted, free of charge')
  })

  it('著作権者は package.json の author と一致する', () => {
    const pkg = JSON.parse(readText('package.json')) as { author: string }
    const license = readText('LICENSE')

    expect(license).toContain(`Copyright (c) 2026 ${pkg.author}`)
  })
})
