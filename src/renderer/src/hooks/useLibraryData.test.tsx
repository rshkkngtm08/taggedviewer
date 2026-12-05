import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'

vi.mock('../lib/ipc', () => ({
  ipc: {
    db: {
      getImages: vi.fn(),
      getImageCount: vi.fn(),
      getTags: vi.fn(),
      getImagesByTagFilter: vi.fn(),
      searchImagesByPrompt: vi.fn(),
    },
  },
}))

import { ipc } from '../lib/ipc'
import { useLibraryData } from './useLibraryData'

const image = (id: number) => ({ id, filepath: `${id}.png` }) as any

describe('useLibraryData', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(ipc.db.getImages).mockReset()
    vi.mocked(ipc.db.getImageCount).mockReset()
    vi.mocked(ipc.db.getTags).mockReset()
    vi.mocked(ipc.db.getImagesByTagFilter).mockReset()
    vi.mocked(ipc.db.searchImagesByPrompt).mockReset()
  })

  it('loads the first page and the tag list once', async () => {
    vi.mocked(ipc.db.getImages).mockResolvedValue({ images: [image(1)], total: 1 })
    vi.mocked(ipc.db.getImageCount).mockResolvedValue(1)
    vi.mocked(ipc.db.getTags).mockResolvedValue([{ name: 'cat', count: 1 }] as any)

    const { result } = renderHook(() => useLibraryData())

    await waitFor(() => expect(result.current.images).toHaveLength(1))
    expect(result.current.tags.map((t) => t.name)).toEqual(['cat'])
    expect(result.current.hasMore).toBe(false)
    expect(ipc.db.getTags).toHaveBeenCalledTimes(1)
  })

  it('appends the next page without refetching tags', async () => {
    vi.mocked(ipc.db.getImages)
      .mockResolvedValueOnce({ images: [image(1)], total: 2 })
      .mockResolvedValueOnce({ images: [image(2)], total: 2 })
    vi.mocked(ipc.db.getImageCount).mockResolvedValue(2)
    vi.mocked(ipc.db.getTags).mockResolvedValue([])

    const { result } = renderHook(() => useLibraryData())
    await waitFor(() => expect(result.current.images).toHaveLength(1))

    act(() => result.current.loadNextPage())
    await waitFor(() => expect(result.current.images).toHaveLength(2))
    expect(result.current.images.map((i) => i.id)).toEqual([1, 2])
    expect(ipc.db.getTags).toHaveBeenCalledTimes(1)
  })

  it('refetches images and tags when a tag filter is selected', async () => {
    vi.mocked(ipc.db.getImages).mockResolvedValue({ images: [image(1)], total: 1 })
    vi.mocked(ipc.db.getImageCount).mockResolvedValue(1)
    vi.mocked(ipc.db.getTags).mockResolvedValue([])
    vi.mocked(ipc.db.getImagesByTagFilter).mockResolvedValue({ images: [image(1)], total: 7 })

    const { result } = renderHook(() => useLibraryData())
    await waitFor(() => expect(result.current.images).toHaveLength(1))

    act(() => result.current.toggleTag('cat'))

    await waitFor(() =>
      expect(ipc.db.getImagesByTagFilter).toHaveBeenCalledWith(
        { all: ['cat'], any: [], none: [] },
        100,
        0,
        'date',
        'desc'
      )
    )
    expect(ipc.db.getTags).toHaveBeenCalledTimes(2)
  })

  it('OR モードで選んだタグは any に入る', async () => {
    vi.mocked(ipc.db.getImages).mockResolvedValue({ images: [image(1)], total: 1 })
    vi.mocked(ipc.db.getImageCount).mockResolvedValue(1)
    vi.mocked(ipc.db.getTags).mockResolvedValue([])
    vi.mocked(ipc.db.getImagesByTagFilter).mockResolvedValue({ images: [], total: 0 })

    const { result } = renderHook(() => useLibraryData())
    await waitFor(() => expect(result.current.images).toHaveLength(1))

    act(() => result.current.setTagMode('any'))
    act(() => result.current.toggleTag('blue'))
    act(() => result.current.toggleTag('red'))

    await waitFor(() =>
      expect(ipc.db.getImagesByTagFilter).toHaveBeenCalledWith(
        { all: [], any: ['blue', 'red'], none: [] },
        100,
        0,
        'date',
        'desc'
      )
    )
  })

  it('NOT モードで選んだタグは none に入り、他のモードからは外れる', async () => {
    vi.mocked(ipc.db.getImages).mockResolvedValue({ images: [image(1)], total: 1 })
    vi.mocked(ipc.db.getImageCount).mockResolvedValue(1)
    vi.mocked(ipc.db.getTags).mockResolvedValue([])
    vi.mocked(ipc.db.getImagesByTagFilter).mockResolvedValue({ images: [], total: 0 })

    const { result } = renderHook(() => useLibraryData())
    await waitFor(() => expect(result.current.images).toHaveLength(1))

    act(() => result.current.toggleTag('cat'))
    act(() => result.current.setTagMode('none'))
    act(() => result.current.toggleTag('cat'))

    await waitFor(() =>
      expect(ipc.db.getImagesByTagFilter).toHaveBeenCalledWith(
        { all: [], any: [], none: ['cat'] },
        100,
        0,
        'date',
        'desc'
      )
    )
  })

  it('filters tags case-insensitively and keeps the current sort order', async () => {
    vi.mocked(ipc.db.getImages).mockResolvedValue({ images: [], total: 0 })
    vi.mocked(ipc.db.getImageCount).mockResolvedValue(0)
    vi.mocked(ipc.db.getTags).mockResolvedValue([
      { name: 'Cat', count: 2 },
      { name: 'cat-dog', count: 9 },
      { name: 'bird', count: 5 },
    ] as any)

    const { result } = renderHook(() => useLibraryData())
    await waitFor(() => expect(result.current.tags).toHaveLength(3))

    // 件数の多い順 (既定) のまま、大文字小文字を無視して絞り込む
    act(() => result.current.setTagSearchTerm('CAT'))
    expect(result.current.filteredTags.map((t) => t.name)).toEqual(['cat-dog', 'Cat'])

    act(() => result.current.setTagSearchTerm(''))
    expect(result.current.filteredTags.map((t) => t.name)).toEqual(['cat-dog', 'bird', 'Cat'])
  })

  it('re-sorts tags when the sort mode changes', async () => {
    vi.mocked(ipc.db.getImages).mockResolvedValue({ images: [], total: 0 })
    vi.mocked(ipc.db.getImageCount).mockResolvedValue(0)
    vi.mocked(ipc.db.getTags).mockResolvedValue([
      { name: 'alpha', count: 1 },
      { name: 'beta', count: 2 },
    ] as any)

    const { result } = renderHook(() => useLibraryData())
    await waitFor(() => expect(result.current.tags).toHaveLength(2))
    // 既定は件数の多い順
    expect(result.current.filteredTags.map((t) => t.name)).toEqual(['beta', 'alpha'])

    act(() => result.current.setTagSort('name'))
    expect(result.current.filteredTags.map((t) => t.name)).toEqual(['alpha', 'beta'])

    // 絞り込んでも名前順のまま
    act(() => result.current.setTagSearchTerm('ALP'))
    expect(result.current.filteredTags.map((t) => t.name)).toEqual(['alpha'])
  })

  it('passes the selected tags together with the prompt query', async () => {
    vi.mocked(ipc.db.getImages).mockResolvedValue({ images: [image(1)], total: 1 })
    vi.mocked(ipc.db.getImageCount).mockResolvedValue(1)
    vi.mocked(ipc.db.getTags).mockResolvedValue([])
    vi.mocked(ipc.db.getImagesByTagFilter).mockResolvedValue({ images: [image(1)], total: 1 })
    vi.mocked(ipc.db.searchImagesByPrompt).mockResolvedValue({ images: [image(2)], total: 1 })

    const { result } = renderHook(() => useLibraryData())
    await waitFor(() => expect(result.current.images).toHaveLength(1))

    act(() => result.current.toggleTag('cat'))
    await waitFor(() => expect(ipc.db.getImagesByTagFilter).toHaveBeenCalled())

    act(() => result.current.setPromptQuery('blue hair'))
    await waitFor(
      () =>
        expect(ipc.db.searchImagesByPrompt).toHaveBeenCalledWith(
          'blue hair',
          100,
          0,
          'date',
          'desc',
          { all: ['cat'], any: [], none: [] }
        ),
      { timeout: 2000 }
    )

    // 検索中のタグ変更でも、新しい条件で引き直す
    act(() => result.current.toggleTag('smile'))
    await waitFor(
      () =>
        expect(ipc.db.searchImagesByPrompt).toHaveBeenCalledWith(
          'blue hair',
          100,
          0,
          'date',
          'desc',
          { all: ['cat', 'smile'], any: [], none: [] }
        ),
      { timeout: 2000 }
    )
  })

  it('decides hasMore from the total returned with the tag page', async () => {
    vi.mocked(ipc.db.getImages).mockResolvedValue({ images: [image(1)], total: 5 })
    vi.mocked(ipc.db.getImageCount).mockResolvedValue(5)
    vi.mocked(ipc.db.getTags).mockResolvedValue([])
    vi.mocked(ipc.db.getImagesByTagFilter).mockResolvedValue({ images: [image(1)], total: 1 })

    const { result } = renderHook(() => useLibraryData())
    await waitFor(() => expect(result.current.images).toHaveLength(1))
    expect(result.current.hasMore).toBe(true)

    act(() => result.current.toggleTag('cat'))

    await waitFor(() => expect(result.current.hasMore).toBe(false))
    // 件数は一覧クエリに同梱されるので、件数用の追加呼び出しは起きない
    expect(ipc.db.getImageCount).not.toHaveBeenCalled()
  })

  it('未絞り込みの初回も一覧と同じ応答の総件数で hasMore を決める', async () => {
    vi.mocked(ipc.db.getImages).mockResolvedValue({ images: [image(1)], total: 250 })
    vi.mocked(ipc.db.getTags).mockResolvedValue([])

    const { result } = renderHook(() => useLibraryData())

    await waitFor(() => expect(result.current.images).toHaveLength(1))
    expect(result.current.hasMore).toBe(true)
    expect(ipc.db.getImageCount).not.toHaveBeenCalled()
  })
})
