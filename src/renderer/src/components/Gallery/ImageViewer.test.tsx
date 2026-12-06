import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { ImageViewer } from './ImageViewer'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { Image, Tag } from '../../types'

const mockImage: Image = {
  id: 1,
  filepath: 'C:\\test\\image.png',
  scanned_at: new Date().toISOString(),
}

const mockTags: Tag[] = [{ id: 1, name: 'tag1', count: 1 }]

// Mock react-i18next
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => key,
  }),
}))

describe('ImageViewer', () => {
  const onClose = vi.fn()
  const onOpenFolder = vi.fn()
  const onToggleFavorite = vi.fn()
  const onTagClick = vi.fn()
  const onPrev = vi.fn()
  const onNext = vi.fn()

  beforeEach(() => {
    vi.clearAllMocks()
    // Mock electron globally for this test if not in setup
    global.window.electron = {
      ipcRenderer: {
        invoke: vi.fn().mockResolvedValue({ text: { parameters: 'test prompt' } }),
      },
    } as any
  })

  it('renders image and handles closing', () => {
    render(
      <ImageViewer
        image={mockImage}
        tags={mockTags}
        onClose={onClose}
        onOpenFolder={onOpenFolder}
        onToggleFavorite={onToggleFavorite}
        onTagClick={onTagClick}
      />
    )

    const img = screen.getByRole('presentation', { hidden: true }) || document.querySelector('img')
    expect(img).toBeInTheDocument()

    // Find close button
    const closeBtn = screen.getByLabelText('viewer.close')
    fireEvent.click(closeBtn)
    expect(onClose).toHaveBeenCalled()
  })

  it('toggles detail pane on image area click', () => {
    render(
      <ImageViewer
        image={mockImage}
        tags={mockTags}
        onClose={onClose}
        onOpenFolder={onOpenFolder}
        onToggleFavorite={onToggleFavorite}
        onTagClick={onTagClick}
      />
    )

    // Initially detail pane should be hidden (check for text that is in detail pane)
    // Note: It might be visible if we just toggle it.
    // In our implementation, clicking the main area toggles it.

    // Find info button or main area
    const mainArea = document.querySelector('.flex-1.flex.items-center.justify-center')
    if (mainArea) fireEvent.click(mainArea)

    expect(screen.getByText('viewer.fileInfo')).toBeInTheDocument()
  })

  it('calls onPrev and onNext when arrows are clicked', () => {
    render(
      <ImageViewer
        image={mockImage}
        tags={mockTags}
        onClose={onClose}
        onOpenFolder={onOpenFolder}
        onToggleFavorite={onToggleFavorite}
        onTagClick={onTagClick}
        onPrev={onPrev}
        onNext={onNext}
      />
    )

    const prevBtn = screen.getByLabelText('viewer.prev')
    const nextBtn = screen.getByLabelText('viewer.next')

    fireEvent.click(prevBtn)
    expect(onPrev).toHaveBeenCalled()

    fireEvent.click(nextBtn)
    expect(onNext).toHaveBeenCalled()
  })

  it('fetches and displays prompt modal', async () => {
    render(
      <ImageViewer
        image={mockImage}
        tags={mockTags}
        onClose={onClose}
        onOpenFolder={onOpenFolder}
        onToggleFavorite={onToggleFavorite}
        onTagClick={onTagClick}
      />
    )

    // Open detail pane first
    const mainArea = document.querySelector('.flex-1.flex.items-center.justify-center')
    if (mainArea) fireEvent.click(mainArea)

    await waitFor(() => {
      expect(screen.getByText('viewer.showPrompt')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('viewer.showPrompt'))
    expect(screen.getByText('viewer.promptTitle')).toBeInTheDocument()
    expect(screen.getByText(/test prompt/)).toBeInTheDocument()
  })

  it('タグ名とお気に入りは別々のボタンで、入れ子になっていない', () => {
    const tags: Tag[] = [{ id: 7, name: 'cat', count: 2, is_favorite: false }]
    render(
      <ImageViewer
        image={mockImage}
        tags={tags}
        onClose={onClose}
        onOpenFolder={onOpenFolder}
        onToggleFavorite={onToggleFavorite}
        onTagClick={onTagClick}
      />
    )

    const mainArea = document.querySelector('.flex-1.flex.items-center.justify-center')
    if (mainArea) fireEvent.click(mainArea)

    const tagButton = screen.getByRole('button', { name: 'cat' })
    const favoriteButton = screen.getByRole('button', { name: 'sidebar.addFavorite' })
    expect(tagButton).not.toContainElement(favoriteButton)

    fireEvent.click(tagButton)
    expect(onTagClick).toHaveBeenCalledWith('cat')
    expect(onToggleFavorite).not.toHaveBeenCalled()

    fireEvent.click(favoriteButton)
    expect(onToggleFavorite).toHaveBeenCalledWith(7)
    expect(onTagClick).toHaveBeenCalledTimes(1)
  })

  it('お気に入りのタグは aria-pressed で状態を表す', () => {
    const tags: Tag[] = [{ id: 8, name: 'dog', count: 1, is_favorite: true }]
    render(
      <ImageViewer
        image={mockImage}
        tags={tags}
        onClose={onClose}
        onOpenFolder={onOpenFolder}
        onToggleFavorite={onToggleFavorite}
        onTagClick={onTagClick}
      />
    )

    const mainArea = document.querySelector('.flex-1.flex.items-center.justify-center')
    if (mainArea) fireEvent.click(mainArea)

    const favoriteButton = screen.getByRole('button', { name: 'sidebar.removeFavorite' })
    expect(favoriteButton).toHaveAttribute('aria-pressed', 'true')
  })

  it('handles multiline prompt and replaces \\n with actual newline', async () => {
    // Override mock to return multiline prompt
    global.window.electron.ipcRenderer.invoke = vi.fn().mockResolvedValue({
      text: { parameters: 'prompt line 1\\nprompt line 2' },
    })

    render(
      <ImageViewer
        image={mockImage}
        tags={mockTags}
        onClose={onClose}
        onOpenFolder={onOpenFolder}
        onToggleFavorite={onToggleFavorite}
        onTagClick={onTagClick}
      />
    )

    // Open detail pane
    const mainArea = document.querySelector('.flex-1.flex.items-center.justify-center')
    if (mainArea) fireEvent.click(mainArea)

    await waitFor(() => {
      expect(screen.getByText('viewer.showPrompt')).toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('viewer.showPrompt'))

    // The text should contain an actual newline instead of \n literal
    const promptElement = screen.getByText(/prompt line 1/)
    expect(promptElement.textContent).toContain('prompt line 1\nprompt line 2')
    expect(promptElement.textContent).not.toContain('\\n')
  })
})
