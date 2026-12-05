import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { Sidebar } from './Sidebar'

vi.mock('react-virtuoso', () => ({
  Virtuoso: ({ data, itemContent }: any) => (
    <div>
      {data.map((item: any, index: number) => (
        <div key={index}>{itemContent(index, item)}</div>
      ))}
    </div>
  ),
}))

// Mock react-i18next
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

describe('Sidebar', () => {
  const defaultProps = {
    tags: [
      { id: 1, name: 'tag1', count: 10, is_favorite: true, is_hidden: false },
      { id: 2, name: 'tag2', count: 5, is_favorite: false, is_hidden: false },
    ],
    tagFilter: { all: [], any: [], none: [] },
    tagMode: 'all' as const,
    onTagModeChange: vi.fn(),
    onTagClick: vi.fn(),
    onToggleSort: vi.fn(),
    onOpenSettings: vi.fn(),
    showHidden: false,
    onToggleShowHidden: vi.fn(),
    onToggleHidden: vi.fn(),
    tagSearchTerm: '',
    onSearchChange: vi.fn(),
    onToggleFavorite: vi.fn(),
    tagGroups: [],
    onGroupClick: vi.fn(),
    onCreateGroup: vi.fn(),
    onEditGroup: vi.fn(),
    libraryPath: null,
    onOpenLibrary: vi.fn(),
    onOpenTagManager: vi.fn(),
    smartFolders: [],
    onSmartFolderClick: vi.fn(),
    onSaveSmartFolder: vi.fn(),
    onDeleteSmartFolder: vi.fn(),
  }

  it('renders favorite tags in a separate section', () => {
    render(<Sidebar {...defaultProps} />)
    const favoriteSectionHeader = screen.getByText('sidebar.favorites')
    expect(favoriteSectionHeader).toBeInTheDocument()
    expect(screen.getByText('sidebar.tags')).toBeInTheDocument()
  })

  it('renders a star button to toggle favorites', () => {
    render(<Sidebar {...defaultProps} />)
    // Find buttons by aria-label
    const starButtons = screen.getAllByRole('button', { name: /favorite/i })
    expect(starButtons.length).toBeGreaterThan(0)
  })

  it('calls onToggleFavorite when star is clicked', () => {
    render(<Sidebar {...defaultProps} />)
    const starButtons = screen.getAllByRole('button', { name: /favorite/i })
    fireEvent.click(starButtons[0])
    expect(defaultProps.onToggleFavorite).toHaveBeenCalledWith(defaultProps.tags[0].id)
  })

  it('changes the tag mode from the AND / OR / NOT buttons', () => {
    render(<Sidebar {...defaultProps} />)
    fireEvent.click(screen.getByLabelText('sidebar.tagModeNone'))
    expect(defaultProps.onTagModeChange).toHaveBeenCalledWith('none')
  })

  it('saves the current filter as a smart folder', () => {
    const onSaveSmartFolder = vi.fn()
    render(
      <Sidebar
        {...defaultProps}
        tagFilter={{ all: ['cat'], any: [], none: [] }}
        onSaveSmartFolder={onSaveSmartFolder}
      />
    )

    fireEvent.click(screen.getByLabelText('sidebar.addSmartFolder'))
    fireEvent.change(screen.getByLabelText('sidebar.smartFolderName'), {
      target: { value: 'cats' },
    })
    fireEvent.click(screen.getByText('common.save'))

    expect(onSaveSmartFolder).toHaveBeenCalledWith('cats')
  })

  it('applies and deletes smart folders', () => {
    const onSmartFolderClick = vi.fn()
    const onDeleteSmartFolder = vi.fn()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    render(
      <Sidebar
        {...defaultProps}
        smartFolders={[{ id: 7, name: 'blue', filter: { all: ['blue'], any: [], none: [] } }]}
        onSmartFolderClick={onSmartFolderClick}
        onDeleteSmartFolder={onDeleteSmartFolder}
      />
    )

    fireEvent.click(screen.getByText('blue'))
    expect(onSmartFolderClick).toHaveBeenCalledWith(
      expect.objectContaining({ id: 7, name: 'blue' })
    )

    fireEvent.click(screen.getByLabelText('sidebar.deleteSmartFolder blue'))
    expect(onDeleteSmartFolder).toHaveBeenCalledWith(7)
    confirmSpy.mockRestore()
  })

  it('does not delete a smart folder when the confirmation is declined', () => {
    const onDeleteSmartFolder = vi.fn()
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false)
    render(
      <Sidebar
        {...defaultProps}
        smartFolders={[{ id: 7, name: 'blue', filter: { all: ['blue'], any: [], none: [] } }]}
        onDeleteSmartFolder={onDeleteSmartFolder}
      />
    )

    fireEvent.click(screen.getByLabelText('sidebar.deleteSmartFolder blue'))

    expect(confirmSpy).toHaveBeenCalled()
    expect(onDeleteSmartFolder).not.toHaveBeenCalled()
    confirmSpy.mockRestore()
  })

  it('saves a smart folder and closes the input when the save succeeds', async () => {
    const onSaveSmartFolder = vi.fn().mockResolvedValue(true)
    render(<Sidebar {...defaultProps} onSaveSmartFolder={onSaveSmartFolder} />)

    fireEvent.click(screen.getByLabelText('sidebar.addSmartFolder'))
    fireEvent.change(screen.getByLabelText('sidebar.smartFolderName'), {
      target: { value: 'blue' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }))

    await waitFor(() => expect(onSaveSmartFolder).toHaveBeenCalledWith('blue'))
    await waitFor(() =>
      expect(screen.queryByLabelText('sidebar.smartFolderName')).not.toBeInTheDocument()
    )
  })

  it('keeps the input open when the save is cancelled', async () => {
    const onSaveSmartFolder = vi.fn().mockResolvedValue(false)
    render(<Sidebar {...defaultProps} onSaveSmartFolder={onSaveSmartFolder} />)

    fireEvent.click(screen.getByLabelText('sidebar.addSmartFolder'))
    fireEvent.change(screen.getByLabelText('sidebar.smartFolderName'), {
      target: { value: 'blue' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'common.save' }))

    await waitFor(() => expect(onSaveSmartFolder).toHaveBeenCalledWith('blue'))
    // 上書きをやめたら、入力した名前を残したままにする
    expect((screen.getByLabelText('sidebar.smartFolderName') as HTMLInputElement).value).toBe(
      'blue'
    )
  })
})
