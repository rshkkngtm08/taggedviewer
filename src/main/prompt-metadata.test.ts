// @vitest-environment node
import { describe, it, expect } from 'vitest'

import { extractPromptFields, parsePngTextChunks } from './prompt-metadata'

const pngChunk = (type: string, data: Buffer): Buffer => {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  // CRC は読まないのでダミー
  return Buffer.concat([length, Buffer.from(type, 'ascii'), data, Buffer.alloc(4)])
}

const pngText = (key: string, value: string): Buffer =>
  pngChunk('tEXt', Buffer.concat([Buffer.from(`${key}\0`, 'latin1'), Buffer.from(value, 'latin1')]))

const pngITxt = (key: string, value: string): Buffer =>
  pngChunk(
    'iTXt',
    Buffer.concat([
      Buffer.from(`${key}\0`, 'utf8'),
      Buffer.from([0, 0]), // 非圧縮
      Buffer.from('\0', 'utf8'), // language tag
      Buffer.from('\0', 'utf8'), // translated keyword
      Buffer.from(value, 'utf8'),
    ])
  )

const buildPng = (chunks: Buffer[]): Buffer =>
  Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', Buffer.alloc(13)),
    ...chunks,
    pngChunk('IDAT', Buffer.alloc(4)),
    pngChunk('IEND', Buffer.alloc(0)),
  ])

describe('parsePngTextChunks', () => {
  it('tEXt と iTXt を取り出す', () => {
    const buffer = buildPng([pngText('parameters', 'a, b'), pngITxt('Comment', '日本語も可')])
    expect(parsePngTextChunks(buffer)).toEqual({
      parameters: 'a, b',
      Comment: '日本語も可',
    })
  })

  it('PNG でなければ空', () => {
    expect(parsePngTextChunks(Buffer.from('not a png at all'))).toEqual({})
  })

  it('途中で切れたバッファでも例外を投げない', () => {
    const buffer = buildPng([pngText('parameters', 'x')])
    expect(() => parsePngTextChunks(buffer.slice(0, 40))).not.toThrow()
  })

  it('IEND で読み取りを止める', () => {
    const buffer = Buffer.concat([
      buildPng([pngText('parameters', 'first')]),
      pngText('parameters', 'after end'),
    ])
    expect(parsePngTextChunks(buffer).parameters).toBe('first')
  })

  it('同じキーが複数あれば後勝ち', () => {
    const buffer = buildPng([pngText('parameters', 'one'), pngText('parameters', 'two')])
    expect(parsePngTextChunks(buffer).parameters).toBe('two')
  })
})

describe('extractPromptFields', () => {
  it('A1111 の parameters から prompt / negative / model / seed を取る', () => {
    const fields = extractPromptFields({
      parameters:
        'masterpiece, 1girl, blue hair\nNegative prompt: lowres, bad anatomy\nSteps: 30, Sampler: DPM++ 2M Karras, CFG scale: 7, Seed: 1234, Model: animagineXL_v4',
    })

    expect(fields.prompt).toBe('masterpiece, 1girl, blue hair')
    expect(fields.negative).toBe('lowres, bad anatomy')
    expect(fields.model).toBe('animagineXL_v4')
    expect(fields.seed).toBe('1234')
    expect(fields.raw).toContain('Negative prompt')
  })

  it('Negative prompt が無い場合も読める', () => {
    const fields = extractPromptFields({
      parameters: 'a cat\nSteps: 20, Sampler: Euler a, Seed: 9',
    })
    expect(fields.prompt).toBe('a cat')
    expect(fields.negative).toBe('')
    expect(fields.seed).toBe('9')
  })

  it('ComfyUI の prompt JSON から正負のプロンプトとモデルを拾う', () => {
    const graph = {
      '3': { class_type: 'KSampler', inputs: { seed: 42 } },
      '6': { class_type: 'CLIPTextEncode', inputs: { text: 'a cat, blue sky' } },
      '7': { class_type: 'CLIPTextEncode', inputs: { text: 'ugly, blurry' } },
      '4': {
        class_type: 'CheckpointLoaderSimple',
        inputs: { ckpt_name: 'animagineXL.safetensors' },
      },
    }
    const fields = extractPromptFields({ prompt: JSON.stringify(graph) })

    expect(fields.prompt).toBe('a cat, blue sky')
    expect(fields.negative).toBe('ugly, blurry')
    expect(fields.model).toBe('animagineXL.safetensors')
    expect(fields.seed).toBe('42')
    expect(fields.raw).toContain('CLIPTextEncode')
  })

  it('NovelAI の Comment JSON を読む', () => {
    const fields = extractPromptFields({
      Comment: JSON.stringify({ prompt: '1girl, solo', uc: 'lowres', seed: 777 }),
      Software: 'NovelAI',
    })
    expect(fields.prompt).toBe('1girl, solo')
    expect(fields.negative).toBe('lowres')
    expect(fields.seed).toBe('777')
  })

  it('メタデータが無ければ全部空', () => {
    expect(extractPromptFields({})).toEqual({
      prompt: '',
      negative: '',
      model: '',
      seed: '',
      raw: '',
    })
    expect(extractPromptFields(null)).toEqual({
      prompt: '',
      negative: '',
      model: '',
      seed: '',
      raw: '',
    })
  })

  it('raw は上限で切る', () => {
    const fields = extractPromptFields({ parameters: 'x'.repeat(50_000) })
    expect(fields.raw.length).toBeLessThanOrEqual(20_000)
  })
})
