/**
 * 複数選択の計算 (画像 ID の配列を返す。並びは昇順)。
 * クリック位置はグリッドの添字で、選択そのものは画像 ID で持つ
 * (ページ送りやフィルタ変更で添字が変わっても選択が壊れないように)。
 */

export function toggleSelection(selected: readonly number[], id: number): number[] {
  if (selected.includes(id)) return selected.filter((item) => item !== id)
  return [...selected, id]
}

/** 添字 from〜to (両端を含む) を既存の選択に足す */
export function rangeSelection(
  selected: readonly number[],
  ids: readonly number[],
  from: number,
  to: number
): number[] {
  if (ids.length === 0) return [...selected]

  const start = Math.max(0, Math.min(from, to))
  const end = Math.min(ids.length - 1, Math.max(from, to))
  if (start > end) return [...selected]

  const merged = new Set(selected)
  for (let i = start; i <= end; i++) {
    const id = ids[i]
    if (id !== undefined) merged.add(id)
  }
  return [...merged].sort((a, b) => a - b)
}
