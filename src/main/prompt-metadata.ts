/**
 * PNG のテキストチャンクから生成プロンプトを取り出す。
 *
 * - A1111 / Forge: tEXt の `parameters` (プロンプト + `Negative prompt:` + `Steps: ...`)
 * - ComfyUI: tEXt の `prompt` (ワークフロー JSON)
 * - NovelAI: tEXt の `Comment` (JSON)
 *
 * 対応していない形式でも `raw` に全文を入れるので、検索では当たる。
 * 画像全体は読まず、先頭 512 KB だけを見る (テキストは IDAT より前にある)。
 */

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const READ_BYTES = 512 * 1024
const MAX_RAW = 20_000
const MAX_PROMPT = 4_000
const MAX_MODEL = 200
const MAX_SEED = 100

export interface PromptFields {
  prompt: string
  negative: string
  model: string
  seed: string
  /** 検索用の全文 (全テキストチャンク) */
  raw: string
}

export function emptyPromptFields(): PromptFields {
  return { prompt: '', negative: '', model: '', seed: '', raw: '' }
}

/** PNG の tEXt / iTXt を読む。PNG でなければ空 */
export function parsePngTextChunks(buffer: Buffer): Record<string, string> {
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return {}

  const text: Record<string, string> = {}
  let pos = 8
  while (pos + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(pos)
    const type = buffer.toString('ascii', pos + 4, pos + 8)
    const dataStart = pos + 8
    const dataEnd = dataStart + length
    // 途中で切れたバッファ (先頭だけ読んだ場合) はここで止める
    if (dataEnd + 4 > buffer.length) break
    const data = buffer.subarray(dataStart, dataEnd)

    if (type === 'tEXt') {
      const keyEnd = data.indexOf(0)
      if (keyEnd !== -1) {
        text[data.toString('utf8', 0, keyEnd)] = data.toString('utf8', keyEnd + 1)
      }
    } else if (type === 'iTXt') {
      const fields = parseITxt(data)
      if (fields) text[fields.key] = fields.value
    } else if (type === 'IEND') {
      break
    } else if (type === 'IDAT' && Object.keys(text).length === 0) {
      // テキストは IDAT より前に置くのが普通。無ければ諦めて残りを読まない
      break
    }

    pos = dataEnd + 4
  }
  return text
}

function parseITxt(data: Buffer): { key: string; value: string } | null {
  const keyEnd = data.indexOf(0)
  if (keyEnd === -1) return null
  const key = data.toString('utf8', 0, keyEnd)

  let cursor = keyEnd + 1
  if (cursor + 2 > data.length) return null
  const compressed = data[cursor] === 1
  cursor += 2 // compression flag + method

  const langEnd = data.indexOf(0, cursor)
  if (langEnd === -1) return null
  cursor = langEnd + 1
  const translatedEnd = data.indexOf(0, cursor)
  if (translatedEnd === -1) return null
  cursor = translatedEnd + 1

  // 圧縮された iTXt は扱わない (稀)
  if (compressed) return null
  return { key, value: data.toString('utf8', cursor) }
}

/** 画像の先頭だけを読んでテキストチャンクを返す */
export async function readPromptText(filepath: string): Promise<Record<string, string>> {
  const { open } = await import('fs/promises')
  const handle = await open(filepath, 'r')
  try {
    const buffer = Buffer.alloc(READ_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, READ_BYTES, 0)
    return parsePngTextChunks(buffer.subarray(0, bytesRead))
  } finally {
    await handle.close()
  }
}

export function extractPromptFields(text: Record<string, string> | null | undefined): PromptFields {
  const fields = emptyPromptFields()
  if (!text) return fields

  const entries = Object.entries(text).filter(
    ([, value]) => typeof value === 'string' && value.length > 0
  )
  if (entries.length === 0) return fields
  fields.raw = entries
    .map(([key, value]) => `${key}: ${value}`)
    .join('\n')
    .slice(0, MAX_RAW)

  const parameters = findText(text, 'parameters')
  if (parameters) applyA1111(fields, parameters)

  if (!fields.prompt) {
    const comfy = findText(text, 'prompt')
    if (comfy) applyComfyUi(fields, comfy)
  }

  if (!fields.prompt) {
    const comment = findText(text, 'Comment')
    if (comment) applyNovelAi(fields, comment)
  }

  fields.prompt = fields.prompt.slice(0, MAX_PROMPT)
  fields.negative = fields.negative.slice(0, MAX_PROMPT)
  fields.model = fields.model.slice(0, MAX_MODEL)
  fields.seed = fields.seed.slice(0, MAX_SEED)
  return fields
}

function findText(text: Record<string, string>, key: string): string | undefined {
  const match = Object.keys(text).find((k) => k.toLowerCase() === key.toLowerCase())
  return match ? text[match] : undefined
}

function applyA1111(fields: PromptFields, parameters: string) {
  const negativeMarker = '\nNegative prompt:'
  const stepsMarker = '\nSteps:'
  const negativeIndex = parameters.indexOf(negativeMarker)
  const stepsIndex = parameters.indexOf(stepsMarker)

  let promptPart = parameters
  let settings = ''

  if (negativeIndex !== -1) {
    promptPart = parameters.slice(0, negativeIndex)
    const rest = parameters.slice(negativeIndex + negativeMarker.length)
    if (stepsIndex > negativeIndex) {
      fields.negative = rest.slice(0, stepsIndex - negativeIndex - negativeMarker.length).trim()
      settings = parameters.slice(stepsIndex + 1)
    } else {
      fields.negative = rest.trim()
    }
  } else if (stepsIndex !== -1) {
    promptPart = parameters.slice(0, stepsIndex)
    settings = parameters.slice(stepsIndex + 1)
  }

  fields.prompt = promptPart.trim()

  const pairs = parseSettings(settings)
  fields.model = pairs['Model'] ?? ''
  fields.seed = pairs['Seed'] ?? ''
}

function parseSettings(settings: string): Record<string, string> {
  const pairs: Record<string, string> = {}
  for (const part of settings.split(',')) {
    const index = part.indexOf(':')
    if (index <= 0) continue
    const key = part.slice(0, index).trim()
    const value = part.slice(index + 1).trim()
    if (key) pairs[key] = value
  }
  return pairs
}

function applyComfyUi(fields: PromptFields, json: string) {
  let graph: unknown
  try {
    graph = JSON.parse(json)
  } catch {
    return
  }
  if (!graph || typeof graph !== 'object') return

  const texts: string[] = []
  let model = ''
  let seed = ''

  for (const node of Object.values(graph as Record<string, unknown>)) {
    if (!node || typeof node !== 'object') continue
    const inputs = (node as { inputs?: Record<string, unknown> }).inputs
    if (!inputs) continue

    if (typeof inputs.text === 'string' && inputs.text.trim()) texts.push(inputs.text)
    if (!model && typeof inputs.ckpt_name === 'string') model = inputs.ckpt_name
    if (!seed && inputs.seed !== undefined && typeof inputs.seed !== 'object') {
      seed = String(inputs.seed)
    }
  }

  // 正負の区別はグラフの接続を見ないと厳密には分からない。先頭 2 つを割り当てる
  if (texts.length > 0) fields.prompt = texts[0]
  if (texts.length > 1) fields.negative = texts[1]
  fields.model ||= model
  fields.seed ||= seed
}

function applyNovelAi(fields: PromptFields, comment: string) {
  let data: Record<string, unknown>
  try {
    const parsed = JSON.parse(comment)
    if (!parsed || typeof parsed !== 'object') return
    data = parsed as Record<string, unknown>
  } catch {
    return
  }

  if (typeof data.prompt === 'string') fields.prompt = data.prompt
  else if (typeof data.caption === 'string') fields.prompt = data.caption

  if (typeof data.uc === 'string') fields.negative = data.uc
  else if (typeof data.negative_prompt === 'string') fields.negative = data.negative_prompt
  else if (typeof data.negative === 'string') fields.negative = data.negative

  if (data.seed !== undefined && typeof data.seed !== 'object') fields.seed = String(data.seed)
  if (typeof data.model === 'string') fields.model = data.model
}
