import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import type { Image, Tag, TagFilter } from '../types'
import type { SortKey, SortOrder } from '../components/Gallery/SortControl'
import { ipc } from '../lib/ipc'

const PAGE_SIZE = 100
/** 1 文字ではほぼ全件に当たるので、2 文字から検索する */
export const PROMPT_SEARCH_MIN_LENGTH = 2
const PROMPT_SEARCH_DEBOUNCE_MS = 250

/** サイドバーで選んだタグをどの条件に入れるか */
export type TagMode = keyof TagFilter

export const emptyTagFilter = (): TagFilter => ({ all: [], any: [], none: [] })

export const hasTagFilter = (filter: TagFilter) =>
  filter.all.length + filter.any.length + filter.none.length > 0

export const useLibraryData = () => {
  const [images, setImages] = useState<Image[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [tagFilter, setTagFilter] = useState<TagFilter>(emptyTagFilter)
  const [tagMode, setTagMode] = useState<TagMode>('all')
  const [sortKey, setSortKey] = useState<SortKey>('date')
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc')
  const [tagSort, setTagSort] = useState<'name' | 'count'>('count')
  const [tagSearchTerm, setTagSearchTerm] = useState('')
  const [hasMore, setHasMore] = useState(true)
  // ランダム順はページごとに引き直すと重複するので、同じシードで並びを固定する
  const [randomSeed, setRandomSeed] = useState(() => Math.floor(Math.random() * 2 ** 31))

  // プロンプト検索。入力のたびに FTS を叩かないよう 250ms 待つ
  const [promptQuery, setPromptQuery] = useState('')
  const [debouncedPrompt, setDebouncedPrompt] = useState('')
  const [promptTotal, setPromptTotal] = useState(0)

  const loadingRef = useRef(false)

  useEffect(() => {
    const timer = setTimeout(
      () => setDebouncedPrompt(promptQuery.trim()),
      PROMPT_SEARCH_DEBOUNCE_MS
    )
    return () => clearTimeout(timer)
  }, [promptQuery])

  // ランダム順を選び直したら並びも引き直す
  useEffect(() => {
    if (sortKey === 'random') setRandomSeed(Math.floor(Math.random() * 2 ** 31))
  }, [sortKey])

  const promptMode = debouncedPrompt.length >= PROMPT_SEARCH_MIN_LENGTH
  const filtered = hasTagFilter(tagFilter)

  const loadData = useCallback(
    async (isInitial = false, offsetOverride?: number) => {
      if (loadingRef.current && !isInitial) return
      loadingRef.current = true

      // ランダム順だけシードを渡す。他の並びはキーで決まるので引数を増やさない
      const fetchPrompt = (limit: number, offset: number) =>
        sortKey === 'random'
          ? ipc.db.searchImagesByPrompt(
              debouncedPrompt,
              limit,
              offset,
              sortKey,
              sortOrder,
              tagFilter,
              randomSeed
            )
          : ipc.db.searchImagesByPrompt(
              debouncedPrompt,
              limit,
              offset,
              sortKey,
              sortOrder,
              tagFilter
            )
      const fetchByFilter = (limit: number, offset: number) =>
        sortKey === 'random'
          ? ipc.db.getImagesByTagFilter(tagFilter, limit, offset, sortKey, sortOrder, randomSeed)
          : ipc.db.getImagesByTagFilter(tagFilter, limit, offset, sortKey, sortOrder)
      const fetchImages = (limit: number, offset: number) =>
        sortKey === 'random'
          ? ipc.db.getImages(limit, offset, sortKey, sortOrder, randomSeed)
          : ipc.db.getImages(limit, offset, sortKey, sortOrder)

      try {
        const offset = offsetOverride ?? 0

        if (isInitial) {
          if (promptMode) {
            // プロンプト検索中も、選択中のタグ条件 (AND / OR / NOT) で絞る
            const page = await fetchPrompt(PAGE_SIZE, offset)
            setImages(page.images)
            setPromptTotal(page.total)
            setHasMore(page.images.length < page.total)
          } else if (filtered) {
            // 一覧と総件数は同じクエリから返る (件数用の 2 往復目をなくす)
            const page = await fetchByFilter(PAGE_SIZE, offset)
            setImages(page.images)
            setPromptTotal(0)
            setHasMore(page.images.length < page.total)
          } else {
            // 一覧と総件数は同じクエリから返る (件数用の 2 往復目をなくす)
            const page = await fetchImages(PAGE_SIZE, offset)
            setImages(page.images)
            setPromptTotal(0)
            setHasMore(page.images.length < page.total)
          }

          // タグ一覧は件数集計が重いので、初回読み込みとスキャン完了時だけ更新する
          setTags(await ipc.db.getTags())
        } else {
          if (promptMode) {
            const page = await fetchPrompt(PAGE_SIZE, offset)
            setImages((prev) => [...prev, ...page.images])
            setPromptTotal(page.total)
            setHasMore(page.images.length === PAGE_SIZE)
          } else {
            const page = filtered
              ? await fetchByFilter(PAGE_SIZE, offset)
              : await fetchImages(PAGE_SIZE, offset)

            setImages((prev) => [...prev, ...page.images])
            setHasMore(page.images.length === PAGE_SIZE)
          }
        }
      } finally {
        loadingRef.current = false
      }
    },
    [tagFilter, filtered, sortKey, sortOrder, promptMode, debouncedPrompt, randomSeed]
  )

  // フィルタやソートが変わったら先頭から読み直す
  useEffect(() => {
    setImages([])
    loadingRef.current = false
    loadData(true, 0)
  }, [loadData])

  const loadNextPage = useCallback(() => {
    loadData(false, images.length)
  }, [loadData, images.length])

  /** タグの件数だけ取り直す。進捗中に一覧を捨てないための軽い更新 */
  const refreshTags = useCallback(async () => {
    setTags(await ipc.db.getTags())
  }, [])

  /** 現在のモードにタグを足す / 外す。1 つのタグは 1 つのモードだけに入る */
  const toggleTag = useCallback(
    (tagName: string | null) => {
      if (!tagName) {
        setTagFilter(emptyTagFilter())
        return
      }
      setTagFilter((prev) => {
        const next: TagFilter = { all: [...prev.all], any: [...prev.any], none: [...prev.none] }
        if (next[tagMode].includes(tagName)) {
          next[tagMode] = next[tagMode].filter((name) => name !== tagName)
          return next
        }
        for (const mode of ['all', 'any', 'none'] as const) {
          next[mode] = next[mode].filter((name) => name !== tagName)
        }
        next[tagMode].push(tagName)
        return next
      })
    },
    [tagMode]
  )

  const removeTag = useCallback((mode: TagMode, tagName: string) => {
    setTagFilter((prev) => ({ ...prev, [mode]: prev[mode].filter((name) => name !== tagName) }))
  }, [])

  const clearTagFilter = useCallback(() => setTagFilter(emptyTagFilter()), [])

  // 並べ替えと小文字化はタグ一覧・並び順が変わったときだけ行う。
  // 検索の 1 文字ごとに 10,000 件を sort / toLowerCase しないための分離
  const sortedTags = useMemo(() => {
    const sorted = [...tags].sort((a, b) => {
      if (tagSort === 'name') return a.name.localeCompare(b.name)
      return (b.count || 0) - (a.count || 0)
    })
    return sorted.map((tag) => ({ tag, lower: tag.name.toLowerCase() }))
  }, [tags, tagSort])

  const filteredTags = useMemo(() => {
    const term = tagSearchTerm.toLowerCase()
    if (!term) return sortedTags.map((entry) => entry.tag)
    return sortedTags.filter((entry) => entry.lower.includes(term)).map((entry) => entry.tag)
  }, [sortedTags, tagSearchTerm])

  return {
    images,
    tags,
    filteredTags,
    tagFilter,
    setTagFilter,
    tagMode,
    setTagMode,
    toggleTag,
    removeTag,
    clearTagFilter,
    sortKey,
    setSortKey,
    sortOrder,
    setSortOrder,
    tagSort,
    setTagSort,
    tagSearchTerm,
    setTagSearchTerm,
    hasMore,
    loadData,
    loadNextPage,
    refreshTags,
    promptQuery,
    setPromptQuery,
    promptMode,
    promptTotal,
  }
}
