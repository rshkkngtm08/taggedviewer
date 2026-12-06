import { render, screen, fireEvent } from '@testing-library/react'
import { ImageGrid } from './ImageGrid'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { Image } from '../../types'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

// jsdom には高さが無く、仮想化すると 1 件も描画されないので全件描く
vi.mock('react-virtuoso', () => ({
  VirtuosoGrid: ({ totalCount, itemContent, components }: any) => {
    const Container = components.List
    const Item = components.Item
    return (
      <Container>
        {Array.from({ length: totalCount }, (_, index) => (
          <Item key={index}>{itemContent(index)}</Item>
        ))}
      </Container>
    )
  },
}))

const images: Image[] = [
  { id: 1, filepath: 'C:\\lib\\one.png', scanned_at: '2026-12-06T00:00:00.000Z' },
  { id: 2, filepath: 'C:\\lib\\two.png', scanned_at: '2026-12-06T00:00:00.000Z' },
  { id: 3, filepath: 'C:\\lib\\three.png', scanned_at: '2026-12-06T00:00:00.000Z' },
]

describe('ImageGrid', () => {
  const onImageClick = vi.fn()
  const onSelect = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('各セルはファイル名を持つ button で、クリックで開く', () => {
    render(<ImageGrid images={images} onImageClick={onImageClick} />)

    const cells = screen.getAllByRole('button')
    expect(cells).toHaveLength(3)
    expect(cells[0].tagName).toBe('BUTTON')
    expect(cells[0]).toHaveAccessibleName('one.png')

    fireEvent.click(cells[1])
    expect(onImageClick).toHaveBeenCalledWith(1)
  })

  it('複数選択できるときは aria-pressed で選択状態を表す', () => {
    render(
      <ImageGrid
        images={images}
        onImageClick={onImageClick}
        onSelect={onSelect}
        selectedIds={[2]}
      />
    )

    const cells = screen.getAllByRole('button')
    expect(cells[0]).toHaveAttribute('aria-pressed', 'false')
    expect(cells[1]).toHaveAttribute('aria-pressed', 'true')
  })

  it('Ctrl / Shift クリックを選択操作として渡す', () => {
    render(
      <ImageGrid images={images} onImageClick={onImageClick} onSelect={onSelect} selectedIds={[]} />
    )

    const cells = screen.getAllByRole('button')
    fireEvent.click(cells[1], { ctrlKey: true })
    expect(onSelect).toHaveBeenCalledWith(1, 'toggle')

    fireEvent.click(cells[2], { shiftKey: true })
    expect(onSelect).toHaveBeenCalledWith(2, 'range')
    expect(onImageClick).not.toHaveBeenCalled()
  })

  it('ドラッグ開始でその画像のパスをメインプロセスへ渡す', () => {
    render(<ImageGrid images={images} onImageClick={onImageClick} />)

    fireEvent.dragStart(screen.getAllByRole('button')[0])
    expect(window.electron.ipcRenderer.send).toHaveBeenCalledWith('ondragstart', 'C:\\lib\\one.png')
  })
})
