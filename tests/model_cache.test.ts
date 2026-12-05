// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { EventEmitter } from 'events'
import { Readable } from 'stream'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'fs'
import { join } from 'path'
import { tmpdir } from 'os'
import { createModelLoader, downloadToFile } from '../src/main/model-cache'

/** https.get の代わりに固定のレスポンスを返す */
const fakeGet = (body: Buffer, contentLength?: number) =>
  ((_: string, callback: (response: any) => void) => {
    const response = Readable.from([body]) as any
    response.statusCode = 200
    response.headers =
      contentLength === undefined ? {} : { 'content-length': String(contentLength) }
    const request = new EventEmitter()
    callback(response)
    return request
  }) as any

describe('model-cache', () => {
  let dir: string

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'taggedviewer-model-'))
  })

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true })
  })

  it('完成してから保存先へ移す (.part を残さない)', async () => {
    const dest = join(dir, 'model.onnx')
    await downloadToFile('https://example.com/model.onnx', dest, {
      get: fakeGet(Buffer.from('model-bytes'), 11),
    })

    expect(readFileSync(dest, 'utf-8')).toBe('model-bytes')
    expect(existsSync(`${dest}.part`)).toBe(false)
  })

  it('サイズが足りないダウンロードは失敗させ、途中ファイルも消す', async () => {
    const dest = join(dir, 'model.onnx')
    await expect(
      downloadToFile('https://example.com/model.onnx', dest, {
        get: fakeGet(Buffer.from('short'), 100),
      })
    ).rejects.toThrow(/incomplete/i)

    expect(existsSync(dest)).toBe(false)
    expect(existsSync(`${dest}.part`)).toBe(false)
  })

  it('同時に呼ばれてもモデルのロードは 1 回だけ', async () => {
    let created = 0
    const load = vi.fn(async () => {
      created++
      await new Promise((resolve) => setTimeout(resolve, 10))
      return { session: created }
    })
    const loader = createModelLoader(load)

    const [a, b] = await Promise.all([loader(), loader()])

    expect(load).toHaveBeenCalledTimes(1)
    expect(a).toBe(b)
  })

  it('ロードに失敗したら次回はやり直す', async () => {
    const load = vi
      .fn()
      .mockRejectedValueOnce(new Error('no model'))
      .mockResolvedValueOnce({ session: 1 })
    const loader = createModelLoader(load)

    await expect(loader()).rejects.toThrow('no model')
    await expect(loader()).resolves.toEqual({ session: 1 })
    expect(load).toHaveBeenCalledTimes(2)
  })
})
