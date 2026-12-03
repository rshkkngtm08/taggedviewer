/**
 * タグ付け 1 枚あたりの実測時間 (ms)。
 * 実測: DirectML で 400〜430 ms/枚 (docs/performance.md の「タグ生成」節)。
 * 並列処理数を 1〜8 に変えても 411〜477 ms なので、ほぼ一定とみなせる。
 */
export const TAGGING_MS_PER_IMAGE = 400

/** 残り枚数から、タグ付け完了までの目安時間 (ms) を返す */
export const estimateTaggingRemainingMs = (
  remaining: number,
  msPerImage: number = TAGGING_MS_PER_IMAGE
): number => Math.max(0, Math.floor(remaining)) * msPerImage

/** 翻訳キーと埋め込む値。表示側で t(key, params) に渡す */
export interface EtaParts {
  key: string
  params?: Record<string, number>
}

/** 目安時間を「約 48 分」「約 1 時間 30 分」のように分ける */
export const etaParts = (remainingMs: number): EtaParts => {
  const totalMinutes = Math.round(remainingMs / 60_000)
  if (totalMinutes < 1) return { key: 'gallery.etaLessThanMinute' }
  if (totalMinutes < 60) return { key: 'gallery.etaMinutes', params: { minutes: totalMinutes } }

  return {
    key: 'gallery.etaHours',
    params: { hours: Math.floor(totalMinutes / 60), minutes: totalMinutes % 60 },
  }
}
