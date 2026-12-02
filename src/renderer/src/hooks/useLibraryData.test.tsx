import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'

vi.mock('../lib/ipc', () => ({
  ipc: {
    db: {
      getImages: vi.fn(),
      getImageCount: vi.fn(),
      getTags: vi.fn(),
      getImagesByTags: vi.fn(),
      getImagesByTagsCount: vi.fn(),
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
    vi.mocked(ipc.db.getImagesByTags).mockReset()
    vi.mocked(ipc.db.getImagesByTagsCount).mockReset()
  })

  it('loads the first page and the tag list once', async () => {
    vi.mocked(ipc.db.getImages).mockResolvedValue([image(1)])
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
      .mockResolvedValueOnce([image(1)])
      .mockResolvedValueOnce([image(2)])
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
    vi.mocked(ipc.db.getImages).mockResolvedValue([image(1)])
    vi.mocked(ipc.db.getImageCount).mockResolvedValue(1)
    vi.mocked(ipc.db.getTags).mockResolvedValue([])
    vi.mocked(ipc.db.getImagesByTags).mockResolvedValue([image(1)])
    vi.mocked(ipc.db.getImagesByTagsCount).mockResolvedValue(1)

    const { result } = renderHook(() => useLibraryData())
    await waitFor(() => expect(result.current.images).toHaveLength(1))

    act(() => result.current.toggleTag('cat'))

    await waitFor(() =>
      expect(ipc.db.getImagesByTags).toHaveBeenCalledWith(['cat'], 100, 0, 'date', 'desc')
    )
    expect(ipc.db.getTags).toHaveBeenCalledTimes(2)
  })
})
