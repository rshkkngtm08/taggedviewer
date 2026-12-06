import fs from 'fs'

/** sharp は CJS なので、require / import のどちらで読んでも同じ型で扱う */
type SharpFactory = typeof import('sharp')

let sharp: SharpFactory | null = null

async function getSharp(): Promise<SharpFactory> {
  if (sharp) return sharp
  if (process.env.NODE_ENV === 'test') {
    sharp = (await import('sharp')).default
  } else {
    // In production, use createRequire to ensure it's loaded from node_modules
    // the variable name is deliberate to avoid vite detection if possible
    const { createRequire } = await import('module')
    const require_ = createRequire(import.meta.url)
    sharp = require_('sharp') as SharpFactory
  }
  return sharp
}

export interface ImageMetadata {
  text: Record<string, string>
  width?: number
  height?: number
  format?: string
  /** ファイルサイズ (バイト) */
  size?: number
  hasExif?: boolean
}

/** PNG のテキストチャンクとして読む上限。巨大な PNG を丸ごと読まない */
const MAX_TEXT_BYTES = 1024 * 1024
/** プロンプト探索で先頭から見る上限 */
const HEAD_SCAN_BYTES = 256 * 1024

async function readHead(filepath: string, maxBytes: number): Promise<Buffer> {
  const handle = await fs.promises.open(filepath, 'r')
  try {
    const buffer = Buffer.alloc(maxBytes)
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

function parseTextChunk(type: string, data: Buffer): { key: string; value: string } | null {
  const keywordNull = data.indexOf(0)
  if (keywordNull === -1) return null
  const key = data.toString('utf8', 0, keywordNull)

  if (type === 'tEXt') {
    return { key, value: data.toString('utf8', keywordNull + 1) }
  }

  // iTXt: keyword\0 compressionFlag(1) compressionMethod(1) language\0 translated\0 text
  let p = keywordNull + 1 + 2
  const langNull = data.indexOf(0, p)
  if (langNull === -1) return null
  p = langNull + 1
  const transNull = data.indexOf(0, p)
  if (transNull === -1) return null
  p = transNull + 1
  return { key, value: data.toString('utf8', p) }
}

/** PNG のチャンクを先頭から読み、tEXt / iTXt だけ取り出す (IDAT は読まない) */
async function readPngText(filepath: string): Promise<Record<string, string>> {
  const text: Record<string, string> = {}
  const handle = await fs.promises.open(filepath, 'r')
  try {
    const header = Buffer.alloc(8)
    let pos = 8
    let textBytes = 0
    while (textBytes < MAX_TEXT_BYTES) {
      const { bytesRead } = await handle.read(header, 0, 8, pos)
      if (bytesRead < 8) break
      const length = header.readUInt32BE(0)
      const type = header.toString('ascii', 4, 8)

      if (type === 'IEND') break
      if (type === 'tEXt' || type === 'iTXt') {
        if (length > MAX_TEXT_BYTES) break
        const data = Buffer.alloc(length)
        await handle.read(data, 0, length, pos + 8)
        const parsed = parseTextChunk(type, data)
        if (parsed) {
          text[parsed.key] = parsed.value
          textBytes += length
        }
      }
      pos += length + 12
    }
  } finally {
    await handle.close()
  }
  return text
}

export async function getImageMetadata(filepath: string): Promise<ImageMetadata | null> {
  try {
    const sharpInstance = await getSharp()
    const metadata = await sharpInstance(filepath).metadata()
    // sharp の型には PNG の text が無いが、実行時は tEXt / iTXt を返す
    const text: Record<string, string> = {
      ...((metadata as { text?: Record<string, string> }).text ?? {}),
    }

    let size: number | undefined
    try {
      size = (await fs.promises.stat(filepath)).size
    } catch {
      // 読めなければサイズは出さない (寸法だけでも返す)
    }

    // PNG で sharp が text を返さないときだけ、チャンクを自分で読む
    if (metadata.format === 'png' && Object.keys(text).length === 0) {
      try {
        Object.assign(text, await readPngText(filepath))
      } catch (e) {
        console.error('[MetadataService] PNG manual parse failed', e)
      }
    }

    // それでも無ければ、先頭だけ見て parameters の有無を確かめる
    if (Object.keys(text).length === 0) {
      try {
        const head = await readHead(filepath, HEAD_SCAN_BYTES)
        if (head.toString('utf8').includes('parameters')) {
          text.parameters = 'Detected potential prompt data in file (parameters)'
        }
      } catch {
        // 読めないファイルは何もしない
      }
    }

    // プロンプトがなくても寸法・形式・サイズは情報パネルに出す
    return {
      text,
      width: metadata.width,
      height: metadata.height,
      format: metadata.format,
      size,
    }
  } catch (err) {
    console.error('[MetadataService] Failed to get metadata', err)
    return null
  }
}
