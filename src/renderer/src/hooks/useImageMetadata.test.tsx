import { renderHook, waitFor, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach } from 'vitest'

const getMetadata = vi.fn()

vi.mock('../lib/ipc', () => ({
  ipc: { image: { getMetadata: (path: string) => getMetadata(path) } },
}))

import { useImageMetadata } from './useImageMetadata'

describe('useImageMetadata', () => {
  beforeEach(() => {
    getMetadata.mockReset()
  })

  it('画像を切り替えたら前のメタデータを残さない', async () => {
    let finishSecond: (value: unknown) => void = () => {}
    getMetadata
      .mockResolvedValueOnce({ width: 100 })
      .mockImplementationOnce(
        () => new Promise((resolve) => (finishSecond = resolve)) as Promise<unknown>
      )

    const { result, rerender } = renderHook(({ path }) => useImageMetadata(path), {
      initialProps: { path: 'a.png' },
    })
    await waitFor(() => expect(result.current).toEqual({ width: 100 }))

    rerender({ path: 'b.png' })

    await waitFor(() => expect(result.current).toBeNull())

    await act(async () => finishSecond({ width: 200 }))
    expect(result.current).toEqual({ width: 200 })
  })

  it('取得に失敗したら null にする', async () => {
    getMetadata.mockRejectedValueOnce(new Error('nope'))
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

    const { result } = renderHook(() => useImageMetadata('a.png'))

    await waitFor(() => expect(result.current).toBeNull())
    consoleError.mockRestore()
  })
})
