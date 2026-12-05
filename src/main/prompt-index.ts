/**
 * 未索引の画像からプロンプトを読み、DB へ入れるループ。
 *
 * DB とファイル読み取りは呼び出し側から差し込む (テストで実データを使わないため)。
 * 読めなかったファイルは「試した」印だけ残し、次回の起動で再試行する。
 */
import { emptyPromptFields, extractPromptFields, type PromptFields } from './prompt-metadata'

export interface PromptIndexItem {
  id: number
  filepath: string
}

export interface PromptIndexRow {
  imageId: number
  fields: PromptFields
  /** null = 読めなかった (次回再試行)、未指定 = 取得時刻を入れる */
  indexedAt?: string | null
}

export interface PromptIndexDeps {
  totalUnindexed: () => number | Promise<number>
  /** afterId より後ろの未索引を返す (ID カーソル) */
  listUnindexed: (limit: number, afterId: number) => PromptIndexItem[] | Promise<PromptIndexItem[]>
  readText: (filepath: string) => Promise<Record<string, string> | null>
  save: (rows: PromptIndexRow[]) => void | Promise<void>
  batchSize?: number
  shouldStop?: () => boolean
  onProgress?: (state: { processed: number; total: number }) => void
}

export interface PromptIndexResult {
  indexed: number
  failed: number
  stopped: boolean
}

export const DEFAULT_PROMPT_BATCH = 200

export async function indexPrompts(deps: PromptIndexDeps): Promise<PromptIndexResult> {
  const batchSize = Math.max(1, deps.batchSize ?? DEFAULT_PROMPT_BATCH)
  const total = await deps.totalUnindexed()
  const result: PromptIndexResult = { indexed: 0, failed: 0, stopped: false }
  if (total === 0) return result

  // 読めなかった行は未索引のまま残るが、カーソルが進むので次回の実行で再試行する
  let lastId = 0
  let processed = 0

  for (;;) {
    if (deps.shouldStop?.()) {
      result.stopped = true
      break
    }

    const batch = await deps.listUnindexed(batchSize, lastId)
    if (batch.length === 0) break
    lastId = batch[batch.length - 1].id

    const rows: PromptIndexRow[] = []
    for (const item of batch) {
      try {
        const text = await deps.readText(item.filepath)
        rows.push({ imageId: item.id, fields: extractPromptFields(text) })
        result.indexed++
      } catch {
        rows.push({ imageId: item.id, fields: emptyPromptFields(), indexedAt: null })
        result.failed++
      }
      processed++
      deps.onProgress?.({ processed, total })
    }
    await deps.save(rows)
    // 最後のバッチに届いたら、空振りの取得をしない
    if (batch.length < batchSize) break
  }

  return result
}
