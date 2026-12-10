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
  files?: string[]
  electronLanguages?: string[]
  publish?: { provider?: string; releaseType?: string }
}

type PackageJson = {
  version: string
  scripts: Record<string, string>
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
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

  it('公開済みリリースへアップロードする (draft のままだと既存リリースに上げられない)', () => {
    expect(readConfig().publish?.provider).toBe('github')
    expect(readConfig().publish?.releaseType).toBe('release')
  })

  it('通常の dist は NSIS のまま。appx は dist:store で作る', () => {
    expect(readConfig().win?.target).toEqual(['nsis'])
    const pkg = JSON.parse(readText('package.json')) as { scripts: Record<string, string> }
    expect(pkg.scripts['dist:store']).toBe(
      'npm run build && electron-builder --win appx --publish never'
    )
  })
})

describe('配布サイズ', () => {
  it('テスト用のモデルキャッシュを同梱しない (モデルは初回に userData へダウンロードする)', () => {
    expect(readConfig().files).toContain('!out/test-user-data/**')
  })

  it('Windows x64 以外のネイティブバイナリを同梱しない', () => {
    const files = readConfig().files ?? []
    for (const pattern of [
      '!node_modules/onnxruntime-node/bin/napi-v6/darwin/**',
      '!node_modules/onnxruntime-node/bin/napi-v6/linux/**',
      '!node_modules/onnxruntime-node/bin/napi-v6/win32/arm64/**',
      '!node_modules/better-sqlite3/prebuilds/darwin-*',
      '!node_modules/better-sqlite3/prebuilds/linux*',
      '!node_modules/better-sqlite3/prebuilds/win32-arm64*',
      '!node_modules/better-sqlite3/deps/**',
    ]) {
      expect(files).toContain(pattern)
    }
  })

  it('Electron の locales は ja と en だけを残す', () => {
    expect(readConfig().electronLanguages).toEqual(['ja', 'en'])
  })

  it('レンダラー専用の依存は devDependencies に置く (バンドル済みなので同梱しない)', () => {
    const pkg = JSON.parse(readText('package.json')) as PackageJson
    const rendererOnly = [
      'i18next',
      'i18next-browser-languagedetector',
      'lucide-react',
      'react',
      'react-dom',
      'react-i18next',
      'react-virtuoso',
    ]
    for (const name of rendererOnly) {
      expect(pkg.devDependencies?.[name]).toBeTruthy()
      expect(pkg.dependencies?.[name]).toBeUndefined()
    }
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
