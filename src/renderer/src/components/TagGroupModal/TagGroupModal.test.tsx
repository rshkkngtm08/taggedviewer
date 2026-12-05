import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { TagGroupModal } from './TagGroupModal'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

// jsdom には高さが無く、仮想化すると 1 件も描画されないので全件描く
vi.mock('react-virtuoso', () => ({
  VirtuosoGrid: ({ data, itemContent }: any) => (
    <div>
      {data.map((item: any, index: number) => (
        <div key={index}>{itemContent(index, item)}</div>
      ))}
    </div>
  ),
}))

const tags = [
  { id: 1, name: 'cat', count: 3 },
  { id: 2, name: 'dog', count: 1 },
]

describe('TagGroupModal', () => {
  const renderModal = (overrides: Partial<Parameters<typeof TagGroupModal>[0]> = {}) =>
    render(
      <TagGroupModal
        isOpen
        onClose={vi.fn()}
        availableTags={tags as any}
        onSave={vi.fn().mockResolvedValue(undefined)}
        {...overrides}
      />
    )

  it('保存できたら名前を trim して閉じる', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    const onClose = vi.fn()
    renderModal({ onSave, onClose })

    fireEvent.change(screen.getByPlaceholderText('groupModal.namePlaceholder'), {
      target: { value: '  cats  ' },
    })
    fireEvent.click(screen.getByText('common.create'))

    await waitFor(() => expect(onSave).toHaveBeenCalledWith('cats', []))
    await waitFor(() => expect(onClose).toHaveBeenCalled())
  })

  it('選んだタグの ID を保存対象にする', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    renderModal({ onSave })

    fireEvent.click(screen.getByText('cat'))
    fireEvent.change(screen.getByPlaceholderText('groupModal.namePlaceholder'), {
      target: { value: 'group' },
    })
    fireEvent.click(screen.getByText('common.create'))

    await waitFor(() => expect(onSave).toHaveBeenCalledWith('group', [1]))
  })

  it('保存に失敗したら閉じずにエラーを出す', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('UNIQUE constraint failed'))
    const onClose = vi.fn()
    renderModal({ onSave, onClose })

    fireEvent.change(screen.getByPlaceholderText('groupModal.namePlaceholder'), {
      target: { value: 'cats' },
    })
    fireEvent.click(screen.getByText('common.create'))

    await waitFor(() => expect(screen.getByText('groupModal.saveFailed')).toBeInTheDocument())
    expect(onClose).not.toHaveBeenCalled()
  })
})
