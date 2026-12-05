import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { SelectionBar } from './SelectionBar'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
  }),
}))

const setup = () => {
  const props = {
    count: 3,
    onClear: vi.fn(),
    onAddTag: vi.fn(async () => {}),
    onRemoveTag: vi.fn(async () => {}),
    onRetag: vi.fn(async () => {}),
    onCopy: vi.fn(async () => {}),
    onMove: vi.fn(async () => {}),
  }
  render(<SelectionBar {...props} />)
  return props
}

const tagInput = () => screen.getByLabelText('selection.tagPlaceholder')
const addButton = () => screen.getByRole('button', { name: 'selection.addTag' })
const removeButton = () => screen.getByRole('button', { name: 'selection.removeTag' })

describe('SelectionBar', () => {
  it('選択枚数を表示する', () => {
    setup()

    expect(screen.getByText(/selection\.count/)).toHaveTextContent('"count":3')
  })

  it('タグ名が空のときは追加・削除を押せない', () => {
    setup()

    expect(addButton()).toBeDisabled()
    expect(removeButton()).toBeDisabled()
  })

  it('前後の空白を落としてタグを追加し、入力をクリアする', async () => {
    const props = setup()

    fireEvent.change(tagInput(), { target: { value: '  cat  ' } })
    fireEvent.click(addButton())

    await waitFor(() => expect(props.onAddTag).toHaveBeenCalledWith('cat'))
    expect(props.onRemoveTag).not.toHaveBeenCalled()
    await waitFor(() => expect(tagInput()).toHaveValue(''))
  })

  it('削除ボタンは onRemoveTag を呼ぶ', async () => {
    const props = setup()

    fireEvent.change(tagInput(), { target: { value: 'cat' } })
    fireEvent.click(removeButton())

    await waitFor(() => expect(props.onRemoveTag).toHaveBeenCalledWith('cat'))
    expect(props.onAddTag).not.toHaveBeenCalled()
  })

  it('Enter キーで追加する', async () => {
    const props = setup()

    fireEvent.change(tagInput(), { target: { value: 'dog' } })
    fireEvent.keyDown(tagInput(), { key: 'Enter' })

    await waitFor(() => expect(props.onAddTag).toHaveBeenCalledWith('dog'))
  })

  it('空白だけの入力では何もしない', async () => {
    const props = setup()

    fireEvent.change(tagInput(), { target: { value: '   ' } })
    fireEvent.click(addButton())

    await waitFor(() => expect(tagInput()).toHaveValue('   '))
    expect(props.onAddTag).not.toHaveBeenCalled()
  })

  it('確認してから onRetag を呼ぶ', async () => {
    const props = setup()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)

    fireEvent.click(screen.getByRole('button', { name: 'selection.retag' }))

    await waitFor(() => expect(props.onRetag).toHaveBeenCalledTimes(1))
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('"count":3'))
    confirmSpy.mockRestore()
  })

  it('確認をキャンセルしたら onRetag を呼ばない', () => {
    const props = setup()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)

    fireEvent.click(screen.getByRole('button', { name: 'selection.retag' }))

    expect(props.onRetag).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
  })

  it('実行中は入力とボタンを無効にする', async () => {
    let finish: () => void = () => {}
    const props = setup()
    props.onAddTag.mockImplementation(
      () => new Promise<void>((resolve) => (finish = resolve)) as Promise<void>
    )

    fireEvent.change(tagInput(), { target: { value: 'cat' } })
    fireEvent.click(addButton())

    await waitFor(() => expect(tagInput()).toBeDisabled())
    expect(screen.getByRole('button', { name: 'selection.retag' })).toBeDisabled()

    finish()
    await waitFor(() => expect(tagInput()).not.toBeDisabled())
  })

  it('コピー / 移動はそれぞれの処理を呼ぶ', async () => {
    const props = setup()

    fireEvent.click(screen.getByRole('button', { name: 'selection.copy' }))
    await waitFor(() => expect(props.onCopy).toHaveBeenCalledTimes(1))

    fireEvent.click(screen.getByRole('button', { name: 'selection.move' }))
    await waitFor(() => expect(props.onMove).toHaveBeenCalledTimes(1))
  })

  it('ファイル操作の進捗とキャンセルを出す', () => {
    const onCancelFileOp = vi.fn()
    const props = {
      count: 3,
      onClear: vi.fn(),
      onAddTag: vi.fn(async () => {}),
      onRemoveTag: vi.fn(async () => {}),
      onRetag: vi.fn(async () => {}),
      onCopy: vi.fn(async () => {}),
      onMove: vi.fn(async () => {}),
      progress: { current: 2, total: 5 },
      onCancelFileOp,
    }
    render(<SelectionBar {...props} />)

    expect(screen.getByText(/selection\.fileProgress/)).toHaveTextContent('"current":2')
    fireEvent.click(screen.getByRole('button', { name: 'selection.cancelFileOp' }))
    expect(onCancelFileOp).toHaveBeenCalledTimes(1)
  })

  it('進捗が無いときはキャンセルを出さない', () => {
    setup()

    expect(screen.queryByRole('button', { name: 'selection.cancelFileOp' })).toBeNull()
  })

  it('解除ボタンは onClear を呼ぶ', () => {
    const props = setup()

    fireEvent.click(screen.getByLabelText('selection.clear'))

    expect(props.onClear).toHaveBeenCalledTimes(1)
  })
})
