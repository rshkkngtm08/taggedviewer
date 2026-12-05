import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { TagGroupModal } from './TagGroupModal'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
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
