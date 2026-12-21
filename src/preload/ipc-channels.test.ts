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

/** `src-tauri/src` の非テストのソースを読む (チャンネルの取りこぼしを防ぐ) */
function rustSources(): { file: string; text: string }[] {
  const dir = join('src-tauri', 'src')
  return readdirSync(dir)
    .filter((name) => name.endsWith('.rs'))
    .map((name) => ({ file: name, text: readFileSync(join(dir, name), 'utf8') }))
}

function channelsIn(pattern: RegExp): string[] {
  const found = new Set<string>()
  for (const { text } of rustSources()) {
    for (const match of text.matchAll(pattern)) found.add(match[1])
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

  it('invoke の許可リストは Rust の dispatch の分岐と一致する', () => {
    const ipc = rustSources().find(({ file }) => file === 'ipc.rs')
    expect(ipc).toBeDefined()
    const dispatchBody = ipc!.text.slice(ipc!.text.indexOf('fn dispatch('))
    const arms = channelsIn(/^\s*"([a-z]+:[A-Za-z]+)"\s*=>/gm)
    expect(arms.length).toBeGreaterThan(0)
    // dispatch の外にある同じ形の文字列を拾っていないことを確かめる
    const dispatchArms = [...dispatchBody.matchAll(/^\s*"([a-z]+:[A-Za-z]+)"\s*=>/gm)].map(
      (m) => m[1]
    )
    expect([...INVOKE_CHANNELS].sort()).toEqual([...new Set(dispatchArms)].sort())
    expect([...INVOKE_CHANNELS].sort()).toEqual(arms)
  })

  it('send の許可リストは shim が送るチャンネルと一致する', () => {
    expect([...SEND_CHANNELS]).toEqual(['ondragstart'])
    const shim = readFileSync(join('ui', 'shim.ts'), 'utf8')
    expect(shim).toContain(`channel === 'ondragstart'`)
  })

  it('Rust が送るチャンネルをすべて受信で許可している', () => {
    const sent = channelsIn(/\.emit\(\s*"([^"]+)"/g)
    expect(sent.length).toBeGreaterThan(0)
    for (const channel of sent) {
      expect(RECEIVE_CHANNELS).toContain(channel)
    }
  })
})
