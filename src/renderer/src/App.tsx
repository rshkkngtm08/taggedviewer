import { useState, useEffect, useMemo, useCallback } from 'react'
import { FolderOpen, Play } from 'lucide-react'
import type { Settings, Tag } from './types'
import { useIpc } from './hooks/useIpc'
import { useLibraryData } from './hooks/useLibraryData'
import { useTagGroups } from './hooks/useTagGroups'
import { ipc } from './lib/ipc'
import { useTranslation } from 'react-i18next'

// Components
import { SettingsModal } from './components/SettingsModal/SettingsModal'
import { Sidebar } from './components/Sidebar/Sidebar'
import { TagGroupModal } from './components/TagGroupModal/TagGroupModal'
import { ImageGrid } from './components/Gallery/ImageGrid'
import { ImageViewer } from './components/Gallery/ImageViewer'
import { Slideshow } from './components/Gallery/Slideshow'
import { ScanningProgress } from './components/Gallery/ScanningProgress'
import { SelectedTagsBar } from './components/Gallery/SelectedTagsBar'
import { SortControl } from './components/Gallery/SortControl'
import { UpdateNotification } from './components/UpdateNotification/UpdateNotification'

function App(): JSX.Element {
  const { t, i18n } = useTranslation()

  const {
    images,
    tags,
    filteredTags,
    selectedTags,
    setSelectedTags,
    sortKey,
    setSortKey,
    sortOrder,
    setSortOrder,
    setTagSort,
    tagSearchTerm,
    setTagSearchTerm,
    hasMore,
    loadData,
    loadNextPage,
    toggleTag,
  } = useLibraryData()

  const {
    tagGroups,
    isGroupModalOpen,
    groupToEdit,
    loadTagGroups,
    openCreateGroup,
    openEditGroup,
    saveGroup,
    deleteGroup,
    closeGroupModal,
  } = useTagGroups()

  const [selectedImageIndex, setSelectedImageIndex] = useState<number | null>(null)
  const [slideshowStartIndex, setSlideshowStartIndex] = useState<number | null>(null)
  const [selectedImageTags, setSelectedImageTags] = useState<Tag[]>([])
  const [showSettings, setShowSettings] = useState(false)
  const [settings, setSettings] = useState<Settings>({ threadCount: 2 })
  const [showHidden, setShowHidden] = useState(false)
  const [libraryPath, setLibraryPath] = useState<string | null>(null)

  const {
    isScanning,
    scanProgress,
    openFolder,
    toggleFavorite,
    toggleHidden,
    showItemInFolder,
    clearLibrary,
    rescanLibrary,
    syncLibrary,
    version,
    updateStatus,
    dismissUpdate,
    downloadUpdate,
    installUpdate,
    checkForUpdates,
    openLibrary,
    getCurrentLibrary,
  } = useIpc(() => loadData(true, 0))

  useEffect(() => {
    const init = async () => {
      const savedSettings = await ipc.settings.get()
      if (savedSettings) {
        setSettings(savedSettings)
        if (savedSettings.language) {
          i18n.changeLanguage(savedSettings.language)
        }
      }

      setLibraryPath(await getCurrentLibrary())
      loadTagGroups()

      // 未処理画像のタグ付けキューはバックグラウンドで再開し、UI 初期化をブロックしない
      ipc.scan.resume().catch((err) => {
        console.error('[App] Failed to resume background scan:', err)
      })
    }
    init()
  }, [loadTagGroups, i18n, getCurrentLibrary])

  const selectedImageId = selectedImageIndex !== null ? images[selectedImageIndex]?.id : undefined

  useEffect(() => {
    if (selectedImageId === undefined) return
    ipc.db.getTagsForImage(selectedImageId).then(setSelectedImageTags)
  }, [selectedImageId])

  const groupModalInitialTags = useMemo(
    () => (groupToEdit ? groupToEdit.tags : tags.filter((t) => selectedTags.includes(t.name))),
    [groupToEdit, tags, selectedTags]
  )

  const updateSettings = async (patch: Partial<Settings>) => {
    const next = { ...settings, ...patch }
    setSettings(next)
    await ipc.settings.set(next)
  }

  const handleTagClick = (tagName: string | null) => {
    toggleTag(tagName)
    setSelectedImageIndex(null)
  }

  const handleGroupClick = (group: { tags: Tag[] }) => {
    setSelectedTags(group.tags.map((tag) => tag.name))
    setSelectedImageIndex(null)
  }

  const handlePrev = useCallback(() => {
    setSelectedImageIndex((prev) => {
      if (prev === null) return null
      return prev > 0 ? prev - 1 : prev
    })
  }, [])

  const handleNext = useCallback(() => {
    if (selectedImageIndex === null) return
    if (selectedImageIndex >= images.length - 1) {
      if (hasMore) loadNextPage()
      return
    }
    setSelectedImageIndex(selectedImageIndex + 1)
  }, [selectedImageIndex, images.length, hasMore, loadNextPage])

  return (
    <div className="flex flex-col h-screen bg-black text-gray-100 overflow-hidden font-sans selection:bg-indigo-500/30">
      <UpdateNotification
        updateStatus={updateStatus}
        onDismiss={dismissUpdate}
        onDownload={downloadUpdate}
        onInstall={installUpdate}
      />
      <div className="flex flex-1 overflow-hidden">
        <Sidebar
          tags={filteredTags}
          activeTags={selectedTags}
          onTagClick={handleTagClick}
          onToggleSort={() => setTagSort((prev) => (prev === 'name' ? 'count' : 'name'))}
          onOpenSettings={() => setShowSettings(true)}
          tagSearchTerm={tagSearchTerm}
          onSearchChange={setTagSearchTerm}
          onToggleFavorite={toggleFavorite}
          showHidden={showHidden}
          onToggleShowHidden={() => setShowHidden((prev) => !prev)}
          onToggleHidden={toggleHidden}
          tagGroups={tagGroups}
          onGroupClick={handleGroupClick}
          onCreateGroup={openCreateGroup}
          onEditGroup={openEditGroup}
          libraryPath={libraryPath}
          onOpenLibrary={openLibrary}
        />

        <main className="flex-1 flex flex-col min-w-0 bg-gray-950/50 relative">
          <div className="flex items-center justify-between p-2 pb-0">
            <SelectedTagsBar
              selectedTags={selectedTags}
              onRemoveTag={(t) => handleTagClick(t)}
              onClearAll={() => setSelectedTags([])}
            />
            <div className="ml-auto px-2 flex items-center gap-2">
              {images.length > 0 && (
                <button
                  onClick={() => setSlideshowStartIndex(0)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-all active:scale-95 shadow-md shadow-indigo-500/10"
                  title={t('slideshow.start')}
                >
                  <Play className="w-3 h-3 fill-white" />
                  <span>{t('slideshow.start')}</span>
                </button>
              )}
              <SortControl
                sortKey={sortKey}
                sortOrder={sortOrder}
                onSortChange={(k, o) => {
                  setSortKey(k)
                  setSortOrder(o)
                }}
              />
            </div>
          </div>
          <div className="flex-1 overflow-y-auto custom-scrollbar">
            {images.length > 0 ? (
              <ImageGrid
                images={images}
                onImageClick={setSelectedImageIndex}
                loadMore={loadNextPage}
                hasMore={hasMore}
              />
            ) : !isScanning ? (
              <div className="flex-1 h-full flex flex-col items-center justify-center text-gray-500 space-y-4">
                <FolderOpen className="w-16 h-16 text-gray-800" />
                <div className="text-center">
                  <p className="text-sm font-bold text-gray-400">{t('app.emptyLibrary')}</p>
                  <button
                    onClick={openFolder}
                    className="mt-4 px-6 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-sm font-bold transition-all active:scale-95 shadow-lg shadow-indigo-500/20"
                  >
                    {t('app.selectFolder')}
                  </button>
                </div>
              </div>
            ) : null}
          </div>

          {isScanning && (
            <ScanningProgress
              current={scanProgress.current}
              total={scanProgress.total}
              phase={scanProgress.phase}
            />
          )}

          {selectedImageIndex !== null && images[selectedImageIndex] && (
            <ImageViewer
              image={images[selectedImageIndex]}
              tags={selectedImageTags}
              onClose={() => setSelectedImageIndex(null)}
              onOpenFolder={showItemInFolder}
              onToggleFavorite={toggleFavorite}
              onTagClick={(name) => {
                setSelectedTags([name])
                setSelectedImageIndex(null)
              }}
              onPrev={selectedImageIndex > 0 ? handlePrev : undefined}
              onNext={selectedImageIndex < images.length - 1 || hasMore ? handleNext : undefined}
            />
          )}

          {slideshowStartIndex !== null && (
            <Slideshow
              images={images}
              startIndex={slideshowStartIndex}
              onClose={() => setSlideshowStartIndex(null)}
              onImageClick={(index) => {
                setSlideshowStartIndex(null)
                setSelectedImageIndex(index)
              }}
            />
          )}
        </main>

        <SettingsModal
          show={showSettings}
          onClose={() => setShowSettings(false)}
          settings={settings}
          onUpdateThreadCount={(count) => updateSettings({ threadCount: count })}
          onUpdateLanguage={(lang) => updateSettings({ language: lang })}
          onUpdateWatch={(enabled) => updateSettings({ watchEnabled: enabled })}
          onUpdateThumbnailQuality={(quality) => updateSettings({ thumbnailQuality: quality })}
          onRescan={rescanLibrary}
          onSync={syncLibrary}
          onClear={clearLibrary}
          version={version}
          updateStatus={updateStatus}
          onCheckForUpdates={checkForUpdates}
          onDownloadUpdate={downloadUpdate}
          onInstallUpdate={installUpdate}
          onSelectLibrary={async () => {
            await openLibrary()
          }}
        />

        <TagGroupModal
          isOpen={isGroupModalOpen}
          onClose={closeGroupModal}
          groupToEdit={groupToEdit}
          availableTags={tags}
          initialTags={groupModalInitialTags}
          onSave={saveGroup}
          onDelete={deleteGroup}
        />
      </div>
    </div>
  )
}

export default App
