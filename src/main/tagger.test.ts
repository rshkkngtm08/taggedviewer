// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('./wd14', () => ({
  tagImageWD14: vi.fn(),
}))

import { generateTags } from './tagger'
import { tagImageWD14 } from './wd14'

describe('generateTags', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('推論の失敗を握り潰さず reject する', async () => {
    vi.mocked(tagImageWD14).mockRejectedValue(new Error('CUDA out of memory'))

    await expect(generateTags('C:/img/a.png')).rejects.toThrow('CUDA out of memory')
  })

  it('タグが 0 件でも成功として空配列を返す', async () => {
    vi.mocked(tagImageWD14).mockResolvedValue([])

    await expect(generateTags('C:/img/b.png')).resolves.toEqual([])
  })
})
