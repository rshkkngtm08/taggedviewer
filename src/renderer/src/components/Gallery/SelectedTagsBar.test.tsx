import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { SelectedTagsBar } from './SelectedTagsBar'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

describe('SelectedTagsBar', () => {
  const filter = { all: ['cat'], any: ['dog', 'fox'], none: ['bad'] }

  it('条件の種類ごとにチップを表示する', () => {
    render(<SelectedTagsBar filter={filter} onRemoveTag={vi.fn()} onClearAll={vi.fn()} />)

    expect(screen.getByText('cat')).toBeInTheDocument()
    expect(screen.getByText('dog')).toBeInTheDocument()
    expect(screen.getByText('fox')).toBeInTheDocument()
    expect(screen.getByText('bad')).toBeInTheDocument()
    expect(screen.getByText('gallery.filterAll')).toBeInTheDocument()
    expect(screen.getByText('gallery.filterAny')).toBeInTheDocument()
    expect(screen.getByText('gallery.filterNone')).toBeInTheDocument()
  })

  it('削除ボタンはモード付きで通知する', () => {
    const onRemoveTag = vi.fn()
    render(<SelectedTagsBar filter={filter} onRemoveTag={onRemoveTag} onClearAll={vi.fn()} />)

    fireEvent.click(screen.getByLabelText('gallery.removeFilter bad'))
    expect(onRemoveTag).toHaveBeenCalledWith('none', 'bad')

    fireEvent.click(screen.getByLabelText('gallery.removeFilter cat'))
    expect(onRemoveTag).toHaveBeenCalledWith('all', 'cat')
  })

  it('すべてクリアを押せる', () => {
    const onClearAll = vi.fn()
    render(<SelectedTagsBar filter={filter} onRemoveTag={vi.fn()} onClearAll={onClearAll} />)
    fireEvent.click(screen.getByText('gallery.clearAll'))
    expect(onClearAll).toHaveBeenCalled()
  })

  it('条件が空なら何も描画しない', () => {
    const { container } = render(
      <SelectedTagsBar
        filter={{ all: [], any: [], none: [] }}
        onRemoveTag={vi.fn()}
        onClearAll={vi.fn()}
      />
    )
    expect(container).toBeEmptyDOMElement()
  })
})
