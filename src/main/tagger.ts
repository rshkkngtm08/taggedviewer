import { tagImageWD14 } from './wd14'

/**
 * Generates tags for an image using the local WD14 Tagger (ONNX).
 * Fallback to Ollama has been removed to optimize for speed and privacy.
 */
export async function generateTags(imagePath: string): Promise<string[]> {
  try {
    // console.log(`[Tagger] Starting WD14 inference for: ${imagePath}`)
    const tags = await tagImageWD14(imagePath)

    if (tags && tags.length > 0) {
      return tags
    }

    return []
  } catch (e) {
    // 失敗を「タグ 0 件の成功」にしない (呼び出し側で再試行できるようにする)
    console.error('[Tagger] WD14 tagging failed:', e)
    throw e
  }
}
