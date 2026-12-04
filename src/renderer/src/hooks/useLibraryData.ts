import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import type { Image, Tag } from '../types'
import type { SortKey, SortOrder } from '../components/Gallery/SortControl'
import { ipc } from '../lib/ipc'

const PAGE_SIZE = 100
/** 1 文字ではほぼ全件に当たるので、2 文字から検索する */
export const PROMPT_SEARCH_MIN_LENGTH = 2
const PROMPT_SEARCH_DEBOUNCE_MS = 250

export const useLibraryData = () => {
  const [images, setImages] = useState<Image[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [sortKey, setSortKey] = useState<SortKey>('date')
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc')
  const [tagSort, setTagSort] = useState<'name' | 'count'>('count')
  const [tagSearchTerm, setTagSearchTerm] = useState('')
  const [hasMore, setHasMore] = useState(true)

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

  const promptMode = debouncedPrompt.length >= PROMPT_SEARCH_MIN_LENGTH

  const loadData = useCallback(
    async (isInitial = false, offsetOverride?: number) => {
      if (loadingRef.current && !isInitial) return
      loadingRef.current = true

      try {
        const offset = offsetOverride ?? 0
        const tagged = !promptMode && selectedTags.length > 0

        if (isInitial) {
          if (promptMode) {
            const page = await ipc.db.searchImagesByPrompt(
              debouncedPrompt,
              PAGE_SIZE,
              offset,
              sortKey,
              sortOrder
            )
            setImages(page.images)
            setPromptTotal(page.total)
            setHasMore(page.images.length < page.total)
          } else if (tagged) {
            // 一覧と総件数は同じクエリから返る (件数用の 2 往復目をなくす)
            const page = await ipc.db.getImagesByTags(
              selectedTags,
              PAGE_SIZE,
              offset,
              sortKey,
              sortOrder
            )
            setImages(page.images)
            setPromptTotal(0)
            setHasMore(page.images.length < page.total)
          } else {
            const imgs = await ipc.db.getImages(PAGE_SIZE, offset, sortKey, sortOrder)
            setImages(imgs)
            setPromptTotal(0)
            setHasMore(imgs.length < (await ipc.db.getImageCount()))
          }

          // タグ一覧は件数集計が重いので、初回読み込みとスキャン完了時だけ更新する
          setTags(await ipc.db.getTags())
        } else {
          if (promptMode) {
            const page = await ipc.db.searchImagesByPrompt(
              debouncedPrompt,
              PAGE_SIZE,
              offset,
              sortKey,
              sortOrder
            )
            setImages((prev) => [...prev, ...page.images])
            setPromptTotal(page.total)
            setHasMore(page.images.length === PAGE_SIZE)
          } else {
            const imgs = tagged
              ? (await ipc.db.getImagesByTags(selectedTags, PAGE_SIZE, offset, sortKey, sortOrder))
                  .images
              : await ipc.db.getImages(PAGE_SIZE, offset, sortKey, sortOrder)

            setImages((prev) => [...prev, ...imgs])
            setHasMore(imgs.length === PAGE_SIZE)
          }
        }
      } finally {
        loadingRef.current = false
      }
    },
    [selectedTags, sortKey, sortOrder, promptMode, debouncedPrompt]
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

  const toggleTag = useCallback((tagName: string | null) => {
    if (!tagName) {
      setSelectedTags([])
      return
    }
    setSelectedTags((prev) =>
      prev.includes(tagName) ? prev.filter((t) => t !== tagName) : [...prev, tagName]
    )
  }, [])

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
    selectedTags,
    setSelectedTags,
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
    toggleTag,
    promptQuery,
    setPromptQuery,
    promptMode,
    promptTotal,
  }
}
