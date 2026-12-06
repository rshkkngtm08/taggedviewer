// @vitest-environment node
import { readdirSync, readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import {
  INVOKE_CHANNELS,
  RECEIVE_CHANNELS,
  SEND_CHANNELS,
  isInvokeChannel,
  isReceiveChannel,
  isSendChannel,
} from './ipc-channels'

/** `src/main` の非テストのソースを読む (チャンネルの取りこぼしを防ぐ) */
function mainSources(): string[] {
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) files.push(path)
    }
  }
  walk('src/main')
  return files
}

function channelsIn(pattern: RegExp): string[] {
  const found = new Set<string>()
  for (const file of mainSources()) {
    for (const match of readFileSync(file, 'utf8').matchAll(pattern)) found.add(match[1])
  }
  return [...found].sort()
}

describe('IPC チャンネルの許可リスト', () => {
  it('登録したチャンネルだけを許可する', () => {
    expect(isInvokeChannel('db:getImages')).toBe(true)
    expect(isInvokeChannel('db:dropEverything')).toBe(false)
    expect(isInvokeChannel(undefined)).toBe(false)
    expect(isInvokeChannel(42)).toBe(false)

    expect(isReceiveChannel('scan:progress')).toBe(true)
    expect(isReceiveChannel('db:getImages')).toBe(false)

    expect(isSendChannel('ondragstart')).toBe(true)
    expect(isSendChannel('scan:progress')).toBe(false)
  })

  it('invoke の許可リストは main の handle と一致する', () => {
    expect([...INVOKE_CHANNELS].sort()).toEqual(channelsIn(/ipcMain\.handle\(\s*'([^']+)'/g))
  })

  it('send の許可リストは main の on と一致する', () => {
    expect([...SEND_CHANNELS].sort()).toEqual(channelsIn(/ipcMain\.on\(\s*'([^']+)'/g))
  })

  it('main が送るチャンネルをすべて受信で許可している', () => {
    const sent = channelsIn(/\bsend\(\s*'([^']+)'/g)
    expect(sent.length).toBeGreaterThan(0)
    for (const channel of sent) {
      expect(RECEIVE_CHANNELS).toContain(channel)
    }
  })
})
