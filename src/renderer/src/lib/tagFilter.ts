import type { TagFilter } from '../types'

/**
 * タグの改名・統合に合わせて、絞り込み条件のタグ名を置き換える。
 * `to` が null なら条件から外す (統合で消えたタグ)。
 */
export const replaceTagInFilter = (
  filter: TagFilter,
  from: string,
  to: string | null
): TagFilter => {
  const replace = (names: string[]) => {
    const next = names.map((name) => (name === from ? to : name))
    return [...new Set(next.filter((name): name is string => !!name))]
  }
  return { all: replace(filter.all), any: replace(filter.any), none: replace(filter.none) }
}
