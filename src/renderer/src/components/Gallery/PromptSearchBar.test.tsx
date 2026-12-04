import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { PromptSearchBar } from './PromptSearchBar'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
  }),
}))

describe('PromptSearchBar', () => {
  it('入力した値を onChange に渡す', () => {
    const onChange = vi.fn()
    render(<PromptSearchBar value="" onChange={onChange} total={0} active={false} />)

    fireEvent.change(screen.getByLabelText('gallery.promptSearchPlaceholder'), {
      target: { value: 'hoge' },
    })

    expect(onChange).toHaveBeenCalledWith('hoge')
  })

  it('検索中は結果の総数を表示する', () => {
    render(<PromptSearchBar value="cat" onChange={vi.fn()} total={12} active />)

    expect(screen.getByText(/gallery\.promptSearchCount/)).toHaveTextContent('"count":12')
  })

  it('検索していないときは件数を出さない', () => {
    render(<PromptSearchBar value="" onChange={vi.fn()} total={0} active={false} />)

    expect(screen.queryByText(/gallery\.promptSearchCount/)).not.toBeInTheDocument()
  })

  it('値があるときだけクリアボタンを出す', () => {
    const { rerender } = render(
      <PromptSearchBar value="" onChange={vi.fn()} total={0} active={false} />
    )
    expect(screen.queryByLabelText('gallery.promptSearchClear')).not.toBeInTheDocument()

    rerender(<PromptSearchBar value="cat" onChange={vi.fn()} total={1} active />)
    expect(screen.getByLabelText('gallery.promptSearchClear')).toBeInTheDocument()
  })

  it('クリアボタンで空文字を渡す', () => {
    const onChange = vi.fn()
    render(<PromptSearchBar value="cat" onChange={onChange} total={1} active />)

    fireEvent.click(screen.getByLabelText('gallery.promptSearchClear'))

    expect(onChange).toHaveBeenCalledWith('')
  })
})
