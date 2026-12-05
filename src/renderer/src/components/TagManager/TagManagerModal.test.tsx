import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { TagManagerModal } from './TagManagerModal'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

vi.mock('react-virtuoso', () => ({
  Virtuoso: ({ data, itemContent }: any) => (
    <div>
      {data.map((item: any, index: number) => (
        <div key={item.id}>{itemContent(index, item)}</div>
      ))}
    </div>
  ),
}))

const tags = [
  { id: 1, name: 'kitten', count: 3 },
  { id: 2, name: 'cat', count: 10 },
]

describe('TagManagerModal', () => {
  const renderModal = (overrides: Partial<Parameters<typeof TagManagerModal>[0]> = {}) =>
    render(
      <TagManagerModal
        isOpen
        onClose={vi.fn()}
        tags={tags}
        onRename={vi.fn().mockResolvedValue({ success: true })}
        onMerge={vi.fn().mockResolvedValue({ merged: true, moved: 2 })}
        onChanged={vi.fn()}
        {...overrides}
      />
    )

  it('タグを選ぶと現在の名前が入力欄に入る', () => {
    renderModal()
    fireEvent.click(screen.getByText('kitten'))
    expect(screen.getByLabelText('tagManager.nameLabel')).toHaveValue('kitten')
  })

  it('改名を実行して成功したら通知する', async () => {
    const onRename = vi.fn().mockResolvedValue({ success: true })
    const onChanged = vi.fn()
    renderModal({ onRename, onChanged })

    fireEvent.click(screen.getByText('kitten'))
    fireEvent.change(screen.getByLabelText('tagManager.nameLabel'), {
      target: { value: 'kitty' },
    })
    fireEvent.click(screen.getByText('tagManager.rename'))

    await waitFor(() => expect(onRename).toHaveBeenCalledWith(1, 'kitty'))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })

  it('重複する名前はエラーを表示し、通知しない', async () => {
    const onRename = vi.fn().mockResolvedValue({ success: false, reason: 'duplicate' })
    const onChanged = vi.fn()
    renderModal({ onRename, onChanged })

    fireEvent.click(screen.getByText('kitten'))
    fireEvent.change(screen.getByLabelText('tagManager.nameLabel'), {
      target: { value: 'cat' },
    })
    fireEvent.click(screen.getByText('tagManager.rename'))

    await waitFor(() => expect(screen.getByText('tagManager.duplicate')).toBeInTheDocument())
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('IPC が失敗してもエラーを出して操作を続けられる', async () => {
    const onRename = vi.fn().mockRejectedValue(new Error('boom'))
    const onChanged = vi.fn()
    renderModal({ onRename, onChanged })

    fireEvent.click(screen.getByText('kitten'))
    fireEvent.change(screen.getByLabelText('tagManager.nameLabel'), {
      target: { value: 'kitty' },
    })
    fireEvent.click(screen.getByText('tagManager.rename'))

    await waitFor(() => expect(screen.getByText('tagManager.failed')).toBeInTheDocument())
    expect(screen.getByText('tagManager.rename')).toBeEnabled()
    expect(onChanged).not.toHaveBeenCalled()
  })

  it('統合は元と先を選んでから実行する', async () => {
    const onMerge = vi.fn().mockResolvedValue({ merged: true, moved: 2 })
    const onChanged = vi.fn()
    renderModal({ onMerge, onChanged })

    fireEvent.click(screen.getByText('kitten'))
    fireEvent.click(screen.getByText('tagManager.startMerge'))
    expect(screen.getByText('tagManager.pickTarget')).toBeInTheDocument()

    fireEvent.click(screen.getByText('cat'))
    fireEvent.click(screen.getByText('tagManager.merge'))

    await waitFor(() => expect(onMerge).toHaveBeenCalledWith(1, 2))
    await waitFor(() => expect(onChanged).toHaveBeenCalled())
  })
})
