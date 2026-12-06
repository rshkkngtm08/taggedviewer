// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { load } from 'js-yaml'

type AppxConfig = {
  identityName?: string
  publisher?: string
  publisherDisplayName?: string
  displayName?: string
  languages?: string[]
}

type BuilderConfig = {
  productName?: string
  win?: { target?: string[] }
  appx?: AppxConfig
}

const root = new URL('../', import.meta.url)

const readText = (file: string): string => readFileSync(new URL(file, root), 'utf8')

const readConfig = (): BuilderConfig => load(readText('electron-builder.yml')) as BuilderConfig

describe('Microsoft Store 版のパッケージ設定', () => {
  it('Partner Center の identity がそのまま入っている', () => {
    const { appx } = readConfig()
    expect(appx?.identityName).toBe('rshkkngtm08.TaggedViewer')
    expect(appx?.publisher).toBe('CN=DF5436AB-7C5B-4531-8BCA-E8704617AAB5')
    expect(appx?.publisherDisplayName).toBe('rshkkngtm08')
  })

  it('表示名は productName と同じで、既定の言語が先頭 (en / ja)', () => {
    const config = readConfig()
    expect(config.appx?.displayName).toBe(config.productName)
    expect(config.appx?.languages).toEqual(['en-US', 'ja-JP'])
  })

  it('通常の dist は NSIS のまま。appx は dist:store で作る', () => {
    expect(readConfig().win?.target).toEqual(['nsis'])
    const pkg = JSON.parse(readText('package.json')) as { scripts: Record<string, string> }
    expect(pkg.scripts['dist:store']).toBe(
      'npm run build && electron-builder --win appx --publish never'
    )
  })
})

describe('MSIX のバージョン', () => {
  it('3 桁のバージョンで、Major は 0 でない (Store は 0 始まりの Major を受け付けない)', () => {
    const pkg = JSON.parse(readText('package.json')) as { version: string }
    expect(pkg.version).toMatch(/^[1-9]\d*\.\d+\.\d+$/)
  })

  it('package-lock.json の version も package.json と揃っている', () => {
    const pkg = JSON.parse(readText('package.json')) as { version: string }
    const lock = JSON.parse(readText('package-lock.json')) as {
      version: string
      packages: Record<string, { version?: string }>
    }
    expect(lock.version).toBe(pkg.version)
    expect(lock.packages['']?.version).toBe(pkg.version)
  })
})
