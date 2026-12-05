import { render, screen, fireEvent } from '@testing-library/react'
import { Slideshow } from './Slideshow'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { Image } from '../../types'

const mockImages: Image[] = [
  { id: 1, filepath: 'C:\\test\\image1.png', scanned_at: new Date().toISOString() },
  { id: 2, filepath: 'C:\\test\\image2.png', scanned_at: new Date().toISOString() },
]

// Mock react-i18next
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

// ランダム順を決定的にする (先頭だけ現在の画像へ寄せる)
vi.mock('../../lib/shuffle', () => ({
  shuffledOrder: (length: number, startIndex: number) => {
    const indices = Array.from({ length }, (_, i) => i)
    const pos = indices.indexOf(startIndex)
    if (pos > 0) {
      indices.splice(pos, 1)
      indices.unshift(startIndex)
    }
    return indices
  },
}))

describe('Slideshow', () => {
  const onClose = vi.fn()
  const onImageClick = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    global.window.electron = {
      ipcRenderer: {
        invoke: vi
          .fn()
          .mockResolvedValue({ width: 800, height: 600, format: 'png', size: 1024 * 1024 }),
      },
    } as any
  })

  it('renders correctly and displays the initial image', () => {
    render(
      <Slideshow images={mockImages} startIndex={0} onClose={onClose} onImageClick={onImageClick} />
    )

    const img = document.querySelector('img')
    expect(img).toBeInTheDocument()
    expect(img?.getAttribute('src')).toContain('C:/test/image1.png')
  })

  it('handles onClose when close button is clicked', () => {
    render(
      <Slideshow images={mockImages} startIndex={0} onClose={onClose} onImageClick={onImageClick} />
    )

    const closeBtn = screen.getByTitle('slideshow.close')
    fireEvent.click(closeBtn)
    expect(onClose).toHaveBeenCalled()
  })

  it('shows the position in the list and moves with the arrow buttons', () => {
    render(
      <Slideshow images={mockImages} startIndex={0} onClose={onClose} onImageClick={onImageClick} />
    )

    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('slideshow.next'))
    expect(screen.getByText('2 / 2')).toBeInTheDocument()
  })

  it('toggles the keyboard shortcut help', () => {
    render(
      <Slideshow images={mockImages} startIndex={0} onClose={onClose} onImageClick={onImageClick} />
    )

    expect(screen.queryByText('slideshow.shortcutsHint')).not.toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('slideshow.shortcuts'))
    expect(screen.getByText('slideshow.shortcutsHint')).toBeInTheDocument()
  })

  it('keeps the shuffled history when more images are loaded', () => {
    const three: Image[] = [
      ...mockImages,
      { id: 3, filepath: 'C:\\test\\image3.png', scanned_at: new Date().toISOString() },
    ]
    const four: Image[] = [
      ...three,
      { id: 4, filepath: 'C:\\test\\image4.png', scanned_at: new Date().toISOString() },
    ]

    const { rerender } = render(
      <Slideshow images={three} startIndex={0} onClose={onClose} onImageClick={onImageClick} />
    )

    fireEvent.click(screen.getByTitle('slideshow.order'))
    expect(screen.getByText('1 / 3')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('slideshow.next'))
    expect(screen.getByText('2 / 3')).toBeInTheDocument()

    // 追加読み込みで枚数が増えても、再生済みの履歴と次の順番は保たれる
    rerender(
      <Slideshow images={four} startIndex={0} onClose={onClose} onImageClick={onImageClick} />
    )
    expect(screen.getByText('2 / 4')).toBeInTheDocument()
    fireEvent.click(screen.getByLabelText('slideshow.next'))
    expect(screen.getByText('3 / 4')).toBeInTheDocument()
  })

  it('handles image clicking to open detail view', () => {
    render(
      <Slideshow images={mockImages} startIndex={0} onClose={onClose} onImageClick={onImageClick} />
    )

    const img = document.querySelector('img')
    if (img && img.parentElement) {
      fireEvent.click(img.parentElement)
    }
    expect(onImageClick).toHaveBeenCalledWith(0)
  })
})
