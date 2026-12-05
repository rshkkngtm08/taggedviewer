// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { mkdtempSync, rmSync, readFileSync, existsSync, writeFileSync, mkdirSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { operateOnFiles, uniqueTargetPath, copyWithoutOverwrite } from '../src/main/file-ops'

describe('ファイルのコピー / 移動', () => {
  let root: string
  let sourceDir: string
  let targetDir: string

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'taggedviewer-fileops-'))
    sourceDir = join(root, 'library')
    targetDir = join(root, 'export')
    mkdirSync(sourceDir, { recursive: true })
  })

  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  const writeImage = (name: string, content = 'fake-png') => {
    const path = join(sourceDir, name)
    writeFileSync(path, content)
    return path
  }

  it('コピーすると元を残して複製する', async () => {
    const source = writeImage('a.png')

    const result = await operateOnFiles([source], targetDir, 'copy')

    expect(result).toEqual({ copied: 1, moved: 0, failed: 0, movedFrom: [], errors: [] })
    expect(existsSync(source)).toBe(true)
    expect(readFileSync(join(targetDir, 'a.png'), 'utf8')).toBe('fake-png')
  })

  it('同名ファイルがあるときは連番を付けて上書きしない', async () => {
    const source = writeImage('a.png')
    mkdirSync(targetDir, { recursive: true })
    writeFileSync(join(targetDir, 'a.png'), 'existing')

    const result = await operateOnFiles([source], targetDir, 'copy')

    expect(result.copied).toBe(1)
    expect(readFileSync(join(targetDir, 'a.png'), 'utf8')).toBe('existing')
    expect(readFileSync(join(targetDir, 'a (1).png'), 'utf8')).toBe('fake-png')
    expect(await uniqueTargetPath(targetDir, source)).toBe(join(targetDir, 'a (2).png'))
  })

  it('移動すると元を消して移動先へ置く', async () => {
    const source = writeImage('b.png')

    const result = await operateOnFiles([source], targetDir, 'move')

    expect(result).toMatchObject({ copied: 0, moved: 1, failed: 0 })
    expect(result.movedFrom).toEqual([source])
    expect(existsSync(source)).toBe(false)
    expect(readFileSync(join(targetDir, 'b.png'), 'utf8')).toBe('fake-png')
  })

  it('移動先が無ければ作る', async () => {
    const source = writeImage('c.png')
    const nested = join(targetDir, 'nested', 'deep')

    const result = await operateOnFiles([source, join(sourceDir, 'missing.png')], nested, 'copy')

    expect(result.copied).toBe(1)
    expect(result.failed).toBe(1)
    expect(result.errors[0]).toContain('missing.png')
    expect(existsSync(join(nested, 'c.png'))).toBe(true)
  })

  it('確認とコピーの間に同名ファイルができても上書きしない', async () => {
    const source = writeImage('race.png')
    mkdirSync(targetDir, { recursive: true })
    writeFileSync(join(targetDir, 'race.png'), 'existing')

    const target = await copyWithoutOverwrite(targetDir, source)

    expect(target).toBe(join(targetDir, 'race (1).png'))
    expect(readFileSync(join(targetDir, 'race.png'), 'utf8')).toBe('existing')
    expect(readFileSync(join(targetDir, 'race (1).png'), 'utf8')).toBe('fake-png')
  })

  it('拡張子のないファイルも連番で扱える', async () => {
    const source = writeImage('noext')
    mkdirSync(targetDir, { recursive: true })
    writeFileSync(join(targetDir, 'noext'), 'existing')

    await operateOnFiles([source], targetDir, 'copy')
    expect(readFileSync(join(targetDir, 'noext (1)'), 'utf8')).toBe('fake-png')
  })
})
