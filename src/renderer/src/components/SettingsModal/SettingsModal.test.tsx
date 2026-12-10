import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { SettingsModal } from './SettingsModal'

// Mock react-i18next
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options ? `${key}:${JSON.stringify(options)}` : key,
    i18n: {
      changeLanguage: vi.fn(),
    },
  }),
}))

describe('SettingsModal', () => {
  const defaultProps = {
    show: true,
    onClose: vi.fn(),
    settings: { threadCount: 2, thumbnailQuality: 'fast' as const },
    onUpdateThreadCount: vi.fn(),
    onUpdateLanguage: vi.fn(),
    onUpdateWatch: vi.fn(),
    onUpdateThumbnailQuality: vi.fn(),
    onSync: vi.fn(),
    onSelectLibrary: vi.fn(),
    onRescan: vi.fn(),
    onClear: vi.fn(),
    version: '1.0.0',
    updateStatus: { available: false, checking: false },
    onCheckForUpdates: vi.fn(),
  }

  it('renders correctly when shown', () => {
    render(<SettingsModal {...defaultProps} />)
    expect(screen.getByText('settings.title')).toBeInTheDocument()
    expect(screen.getByText('settings.threadCount')).toBeInTheDocument()
    expect(screen.getByRole('slider')).toHaveValue('2')
  })

  it('calls onClose when close button is clicked', () => {
    render(<SettingsModal {...defaultProps} />)
    const closeButtons = screen.getAllByText('common.cancel')
    fireEvent.click(closeButtons[0])
    expect(defaultProps.onClose).toHaveBeenCalled()
  })

  it('calls onUpdateThreadCount when slider changes', () => {
    render(<SettingsModal {...defaultProps} />)
    const slider = screen.getByRole('slider')
    fireEvent.change(slider, { target: { value: '4' } })
    expect(defaultProps.onUpdateThreadCount).toHaveBeenCalledWith(4)
  })

  it('calls onUpdateThumbnailQuality when 高画質 is selected', () => {
    render(<SettingsModal {...defaultProps} />)

    // 高速生成が既定で選ばれている
    expect(screen.getByText('settings.thumbnailQuality')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'settings.thumbnailFast' })).toHaveAttribute(
      'aria-pressed',
      'true'
    )

    fireEvent.click(screen.getByRole('button', { name: 'settings.thumbnailHigh' }))
    expect(defaultProps.onUpdateThumbnailQuality).toHaveBeenCalledWith('high')
  })

  it('calls onRescan and onClear when buttons are clicked', () => {
    render(<SettingsModal {...defaultProps} />)
    fireEvent.click(screen.getByText('settings.rescan'))
    expect(defaultProps.onRescan).toHaveBeenCalled()

    fireEvent.click(screen.getByText('settings.clear'))
    expect(defaultProps.onClear).toHaveBeenCalled()
  })

  it('Microsoft Store 版ではアップデートの確認ボタンを出さず、配信元を表示する', () => {
    render(
      <SettingsModal
        {...defaultProps}
        updateStatus={{ available: false, checking: false, storeManaged: true }}
      />
    )

    expect(screen.getByText('settings.updateStatus.storeManaged')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'settings.checkUpdates' })).toBeNull()
  })

  it('does not render when show is false', () => {
    const { container } = render(<SettingsModal {...defaultProps} show={false} />)
    expect(container.firstChild).toBeNull()
  })

  it('opens the user guide from the app information section', () => {
    const openExternal = vi.mocked(window.api.openExternal)
    openExternal.mockClear()
    render(<SettingsModal {...defaultProps} />)

    fireEvent.click(screen.getByRole('button', { name: 'settings.openManual' }))

    expect(openExternal).toHaveBeenCalledWith('https://rshkkngtm08.github.io/taggedviewer/')
  })

  it('エクスポートの結果を表示する', async () => {
    const onExportTags = vi.fn().mockResolvedValue({
      success: true,
      filePath: 'C:/lib/tags.json',
      tags: 3,
      images: 5,
      links: 9,
    })
    render(<SettingsModal {...defaultProps} onExportTags={onExportTags} />)

    fireEvent.click(screen.getByRole('button', { name: 'settings.exportTags' }))

    await waitFor(() => {
      expect(
        screen.getByText(/settings\.exportDone.*"tags":3.*"images":5.*"links":9/)
      ).toBeInTheDocument()
    })
    expect(onExportTags).toHaveBeenCalledTimes(1)
  })

  it('バックアップのキャンセルでは何も表示しない', async () => {
    const onExportTags = vi.fn().mockResolvedValue({ success: false, canceled: true })
    render(<SettingsModal {...defaultProps} onExportTags={onExportTags} />)

    fireEvent.click(screen.getByRole('button', { name: 'settings.exportTags' }))

    await waitFor(() => expect(onExportTags).toHaveBeenCalled())
    expect(screen.queryByText(/settings\.exportDone/)).toBeNull()
    expect(screen.queryByText('settings.backupFailed')).toBeNull()
  })

  it('形式が違うファイルはエラーを表示する', async () => {
    const onImportTags = vi.fn().mockResolvedValue({ success: false, reason: 'invalid' })
    render(<SettingsModal {...defaultProps} onImportTags={onImportTags} />)

    fireEvent.click(screen.getByRole('button', { name: 'settings.importTags' }))

    await waitFor(() => {
      expect(screen.getByText('settings.backupInvalid')).toBeInTheDocument()
    })
    expect(onImportTags).toHaveBeenCalledTimes(1)
  })
})
