// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'
import sharp from 'sharp'

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  stat: vi.fn(),
}))

vi.mock('fs', () => ({
  default: { promises: { open: mocks.open, stat: mocks.stat } },
}))
vi.mock('sharp')

import { getImageMetadata } from './MetadataService'

/** ファイル全体を返す偽のハンドル。read(buf, off, len, pos) だけ実装する */
const fakeFile = (content: Buffer) => ({
  read: vi.fn(async (buf: Buffer, offset: number, length: number, position: number) => {
    const slice = content.subarray(position, position + length)
    slice.copy(buf, offset)
    return { bytesRead: slice.length }
  }),
  close: vi.fn(async () => {}),
})

const pngWithText = (key: string, value: string) => {
  const data = Buffer.concat([Buffer.from(key), Buffer.from([0]), Buffer.from(value)])
  const chunk = Buffer.alloc(8 + data.length + 4)
  chunk.writeUInt32BE(data.length, 0)
  chunk.write('tEXt', 4)
  data.copy(chunk, 8)
  const iend = Buffer.alloc(12)
  iend.write('IEND', 4)
  const header = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  return Buffer.concat([header, chunk, iend])
}

describe('MetadataService', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.stat.mockResolvedValue({ size: 2048 })
    mocks.open.mockResolvedValue(fakeFile(Buffer.alloc(0)))
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })

  it('sharp が失敗したら null', async () => {
    vi.mocked(sharp).mockReturnValue({
      metadata: vi.fn().mockRejectedValue(new Error('Failed')),
    } as any)

    await expect(getImageMetadata('test.png')).resolves.toBeNull()
  })

  it('sharp の text をそのまま使う', async () => {
    vi.mocked(sharp).mockReturnValue({
      metadata: vi.fn().mockResolvedValue({ format: 'png', text: { parameters: 'prompt text' } }),
    } as any)

    const result = await getImageMetadata('test.png')
    expect(result?.text.parameters).toBe('prompt text')
  })

  it('PNG の tEXt をヘッダから順に読み、IEND で止める', async () => {
    vi.mocked(sharp).mockReturnValue({
      metadata: vi.fn().mockResolvedValue({ format: 'png', text: {} }),
    } as any)
    mocks.open.mockResolvedValue(fakeFile(pngWithText('parameters', 'manual prompt')))

    const result = await getImageMetadata('test.png')

    expect(result?.text.parameters).toBe('manual prompt')
  })

  it('寸法・形式・サイズを返す', async () => {
    vi.mocked(sharp).mockReturnValue({
      metadata: vi.fn().mockResolvedValue({ format: 'png', width: 640, height: 480, text: {} }),
    } as any)
    mocks.stat.mockResolvedValue({ size: 2048 })

    const result = await getImageMetadata('test.png')

    expect(result).toMatchObject({ width: 640, height: 480, format: 'png', size: 2048 })
  })

  it('プロンプトが無くても画像情報を返す', async () => {
    vi.mocked(sharp).mockReturnValue({
      metadata: vi.fn().mockResolvedValue({ format: 'jpeg', width: 100, height: 50 }),
    } as any)

    const result = await getImageMetadata('plain.jpg')

    expect(result).toEqual({ text: {}, width: 100, height: 50, format: 'jpeg', size: 2048 })
  })

  it('テキストが取れなければ先頭だけ走査して parameters を探す', async () => {
    vi.mocked(sharp).mockReturnValue({
      metadata: vi.fn().mockResolvedValue({ format: 'jpeg', text: {} }),
    } as any)
    mocks.open.mockResolvedValue(fakeFile(Buffer.from('...data... parameters: raw prompt ...')))

    const result = await getImageMetadata('test.jpg')

    expect(result?.text.parameters).toContain('Detected potential prompt')
  })

  it('先頭の走査はファイル全体を読まない', async () => {
    vi.mocked(sharp).mockReturnValue({
      metadata: vi.fn().mockResolvedValue({ format: 'jpeg', text: {} }),
    } as any)
    const handle = fakeFile(Buffer.alloc(5 * 1024 * 1024))
    mocks.open.mockResolvedValue(handle)

    await getImageMetadata('big.jpg')

    // 1 回の read で要求するのは上限まで (全体サイズではない)
    for (const call of handle.read.mock.calls) {
      expect(call[2]).toBeLessThanOrEqual(256 * 1024)
    }
  })

  it('stat に失敗しても寸法だけ返す', async () => {
    vi.mocked(sharp).mockReturnValue({
      metadata: vi.fn().mockResolvedValue({ format: 'jpeg', width: 10, height: 10, text: {} }),
    } as any)
    mocks.stat.mockRejectedValue(new Error('gone'))
    mocks.open.mockRejectedValue(new Error('gone'))

    const result = await getImageMetadata('gone.jpg')

    expect(result).toMatchObject({ width: 10, height: 10, size: undefined })
  })
})
