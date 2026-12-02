import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import type { Image, Tag } from '../types'
import type { SortKey, SortOrder } from '../components/Gallery/SortControl'
import { ipc } from '../lib/ipc'

const PAGE_SIZE = 100

export const useLibraryData = () => {
  const [images, setImages] = useState<Image[]>([])
  const [tags, setTags] = useState<Tag[]>([])
  const [selectedTags, setSelectedTags] = useState<string[]>([])
  const [sortKey, setSortKey] = useState<SortKey>('date')
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc')
  const [tagSort, setTagSort] = useState<'name' | 'count'>('count')
  const [tagSearchTerm, setTagSearchTerm] = useState('')
  const [hasMore, setHasMore] = useState(true)

  const loadingRef = useRef(false)

  const loadData = useCallback(
    async (isInitial = false, offsetOverride?: number) => {
      if (loadingRef.current && !isInitial) return
      loadingRef.current = true

      try {
        const offset = offsetOverride ?? 0
        const imgs =
          selectedTags.length > 0
            ? await ipc.db.getImagesByTags(selectedTags, PAGE_SIZE, offset, sortKey, sortOrder)
            : await ipc.db.getImages(PAGE_SIZE, offset, sortKey, sortOrder)

        if (isInitial) {
          setImages(imgs)
          const count =
            selectedTags.length > 0
              ? await ipc.db.getImagesByTagsCount(selectedTags)
              : await ipc.db.getImageCount()
          setHasMore(imgs.length < count)

          // タグ一覧は件数集計が重いので、初回読み込みとスキャン完了時だけ更新する
          setTags(await ipc.db.getTags())
        } else {
          setImages((prev) => [...prev, ...imgs])
          setHasMore(imgs.length === PAGE_SIZE)
        }
      } finally {
        loadingRef.current = false
      }
    },
    [selectedTags, sortKey, sortOrder]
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

  const filteredTags = useMemo(() => {
    return tags
      .filter((t) => t.name.toLowerCase().includes(tagSearchTerm.toLowerCase()))
      .sort((a, b) => {
        if (tagSort === 'name') return a.name.localeCompare(b.name)
        return (b.count || 0) - (a.count || 0)
      })
  }, [tags, tagSort, tagSearchTerm])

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
  }
}
