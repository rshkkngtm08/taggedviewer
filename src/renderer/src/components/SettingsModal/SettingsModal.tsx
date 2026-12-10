import {
  X,
  Settings as SettingsIcon,
  Trash2,
  RefreshCw,
  AlertTriangle,
  Download,
  Languages,
  FolderOpen,
  FolderSync,
  Github,
  Image as ImageIcon,
  BookOpen,
  Upload,
} from 'lucide-react'
import { Settings, TagExportResult, TagImportResultIpc, UpdateInfo } from '../../types'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'

type BackupFailureReason = 'no-library' | 'invalid' | 'error'

interface SettingsModalProps {
  show: boolean
  onClose: () => void
  settings: Settings
  onUpdateThreadCount: (count: number) => void
  onUpdateLanguage: (lang: string) => void
  onUpdateWatch: (enabled: boolean) => void
  onUpdateThumbnailQuality: (quality: 'fast' | 'high') => void
  onRescan: () => void
  onSync: () => void
  /** タグ・お気に入りを JSON に書き出す */
  onExportTags?: () => Promise<TagExportResult>
  /** 書き出した JSON からタグを復元する */
  onImportTags?: () => Promise<TagImportResultIpc>
  onClear: () => void
  version?: string
  updateStatus?: {
    available: boolean
    info?: UpdateInfo
    checking: boolean
    downloading?: boolean
    downloadPercent?: number
    downloaded?: boolean
    /** MSIX (Microsoft Store) 版。更新は Store が配信する */
    storeManaged?: boolean
  }
  onCheckForUpdates?: () => void
  onDownloadUpdate?: () => void
  onInstallUpdate?: () => void
  onSelectLibrary: () => void
}

const RELEASES_URL = 'https://github.com/rshkkngtm08/taggedviewer/releases'
const REPOSITORY_URL = 'https://github.com/rshkkngtm08/taggedviewer'
const MANUAL_URL = 'https://rshkkngtm08.github.io/taggedviewer/'

export const SettingsModal = ({
  show,
  onClose,
  settings,
  onUpdateThreadCount,
  onUpdateLanguage,
  onUpdateWatch,
  onUpdateThumbnailQuality,
  onRescan,
  onSync,
  onExportTags,
  onImportTags,
  onClear,
  version,
  updateStatus,
  onCheckForUpdates,
  onDownloadUpdate,
  onInstallUpdate,
  onSelectLibrary,
}: SettingsModalProps) => {
  const { t, i18n } = useTranslation()
  const [backupMessage, setBackupMessage] = useState<{ text: string; error?: boolean } | null>(null)
  if (!show) return null

  const failureKey = (reason?: BackupFailureReason) =>
    reason === 'invalid'
      ? 'settings.backupInvalid'
      : reason === 'no-library'
        ? 'settings.backupNoLibrary'
        : 'settings.backupFailed'

  const handleExportTags = async () => {
    if (!onExportTags) return
    const result = await onExportTags()
    if (result.success) {
      setBackupMessage({
        text: t('settings.exportDone', {
          tags: result.tags,
          images: result.images,
          links: result.links,
        }),
      })
      return
    }
    if (result.canceled) return
    setBackupMessage({ text: t(failureKey(result.reason)), error: true })
  }

  const handleImportTags = async () => {
    if (!onImportTags) return
    const result = await onImportTags()
    if (result.success) {
      setBackupMessage({
        text: t('settings.importDone', {
          tags: result.tags,
          links: result.linksAdded,
          matched: result.imagesMatched,
          missing: result.imagesMissing,
          images: result.imagesMatched + result.imagesMissing,
        }),
      })
      return
    }
    if (result.canceled) return
    setBackupMessage({ text: t(failureKey(result.reason)), error: true })
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[90vh] bg-gray-900 border border-gray-800 rounded-2xl shadow-2xl overflow-hidden animate-in zoom-in-95 duration-200 flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-6 py-4 border-b border-gray-800 flex items-center justify-between">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <SettingsIcon className="w-5 h-5 text-indigo-400" />
            {t('settings.title')}
          </h2>
          <button
            onClick={onClose}
            className="p-1 hover:bg-gray-800 rounded-lg text-gray-500 hover:text-white transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-6 overflow-y-auto flex-1 custom-scrollbar">
          {/* Language Settings */}
          <div className="space-y-3">
            <label className="text-sm font-semibold text-gray-300 flex items-center justify-between">
              <span className="flex items-center gap-2">
                <Languages className="w-4 h-4 text-indigo-400" />
                {t('settings.language')}
              </span>
              <select
                className="bg-gray-800 border-none text-xs rounded-md px-2 py-1 text-gray-300 focus:ring-1 focus:ring-indigo-500"
                value={settings.language || 'en'}
                onChange={(e) => {
                  const newLang = e.target.value
                  onUpdateLanguage(newLang)
                  i18n.changeLanguage(newLang)
                }}
              >
                <option value="en">English (US)</option>
                <option value="ja">日本語 (JP)</option>
              </select>
            </label>
          </div>

          <div className="space-y-3">
            <label className="text-sm font-semibold text-gray-300 flex items-center gap-2">
              <ImageIcon className="w-4 h-4 text-indigo-400" />
              {t('settings.thumbnailQuality')}
            </label>
            <div className="flex gap-2">
              {(['fast', 'high'] as const).map((quality) => {
                const active = (settings.thumbnailQuality ?? 'fast') === quality
                return (
                  <button
                    key={quality}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onUpdateThumbnailQuality(quality)}
                    className={`flex-1 px-3 py-2 rounded-lg text-xs font-semibold border transition-colors ${
                      active
                        ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30'
                        : 'bg-gray-800 text-gray-400 border-gray-700 hover:text-gray-200'
                    }`}
                  >
                    {quality === 'fast' ? t('settings.thumbnailFast') : t('settings.thumbnailHigh')}
                  </button>
                )
              })}
            </div>
            <p className="text-xs text-gray-500 leading-relaxed bg-gray-950/50 p-3 rounded-lg border border-gray-800">
              {t('settings.thumbnailQualityDesc')}
            </p>
          </div>

          <div className="space-y-3">
            <label className="text-sm font-semibold text-gray-300 flex items-center justify-between">
              {t('settings.threadCount')}
              <span className="text-indigo-400 font-mono text-xs bg-indigo-500/10 px-2 py-0.5 rounded-full border border-indigo-500/20">
                {settings.threadCount}
              </span>
            </label>
            <input
              type="range"
              min="1"
              max="8"
              step="1"
              value={settings.threadCount}
              onChange={(e) => onUpdateThreadCount(parseInt(e.target.value))}
              className="w-full h-1.5 bg-gray-800 rounded-lg appearance-none cursor-pointer accent-indigo-500"
            />
            <div className="flex justify-between items-center bg-zinc-800/50 p-4 rounded-lg border border-zinc-700">
              <div>
                <p className="text-zinc-200 font-medium">{t('settings.github')}</p>
                <p className="text-zinc-400 text-sm">{t('settings.githubDesc')}</p>
              </div>
              <button
                onClick={() => window.api.openExternal(REPOSITORY_URL)}
                className="flex items-center gap-2 px-4 py-2 bg-zinc-700 hover:bg-zinc-600 text-zinc-200 rounded-lg transition-colors border border-zinc-600"
              >
                <Github size={18} />
                GitHub
              </button>
            </div>
            <div className="flex justify-between text-[10px] text-gray-500 font-medium">
              <span>{t('settings.singleStable')}</span>
              <span>{t('settings.faster')}</span>
              <span>{t('settings.aggressive')}</span>
            </div>
            <p className="text-xs text-gray-500 leading-relaxed bg-gray-950/50 p-3 rounded-lg border border-gray-800">
              {t('settings.threadCountDesc')}
            </p>
          </div>

          <div className="h-px bg-gray-800" />

          <div className="space-y-4">
            <label className="text-sm font-semibold text-gray-300">{t('settings.library')}</label>

            <div className="space-y-4">
              <div className="bg-gray-950/50 p-4 rounded-xl border border-gray-800 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 text-xs font-medium text-gray-400">
                    <FolderOpen className="w-3.5 h-3.5 text-indigo-400" />
                    {t('settings.libraryPath')}
                  </div>
                  <button
                    onClick={onSelectLibrary}
                    className="px-2 py-1 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 text-[10px] font-bold rounded border border-indigo-500/20 transition-all"
                  >
                    {t('settings.setLibrary')}
                  </button>
                </div>
                <div className="px-3 py-2 bg-black/40 rounded-lg border border-gray-800/50">
                  <p className="text-[10px] text-gray-400 font-mono break-all line-clamp-2">
                    {settings.libraryPath || t('settings.noLibrary')}
                  </p>
                </div>
                <div className="flex items-center justify-between">
                  <div className="flex items-start gap-2">
                    <FolderSync className="w-3 h-3 text-indigo-500/50 mt-0.5" />
                    <div>
                      <p className="text-xs font-medium text-gray-300">{t('settings.autoSync')}</p>
                      <p className="text-[9px] text-gray-500 leading-tight">
                        {t('settings.autoSyncDesc')}
                      </p>
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer">
                    <input
                      type="checkbox"
                      className="sr-only peer"
                      checked={settings.watchEnabled || false}
                      onChange={(e) => onUpdateWatch(e.target.checked)}
                    />
                    <div className="w-8 h-4 bg-gray-700 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full rtl:peer-checked:after:-translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:start-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-indigo-600"></div>
                  </label>
                </div>
              </div>

              <button
                onClick={onRescan}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 hover:text-indigo-300 border border-indigo-500/20 rounded-xl text-sm font-bold transition-all active:scale-[0.98]"
              >
                <RefreshCw className="w-4 h-4" />
                {t('settings.rescan')}
              </button>
              <p className="text-[10px] text-gray-500 px-1">{t('settings.rescanDesc')}</p>

              <button
                onClick={onSync}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-400 hover:text-indigo-300 border border-indigo-500/20 rounded-xl text-sm font-bold transition-all active:scale-[0.98]"
              >
                <RefreshCw className="w-4 h-4" />
                {t('settings.sync')}
              </button>
              <p className="text-[10px] text-gray-500 px-1">{t('settings.syncDesc')}</p>

              <div className="space-y-2 pt-2">
                <p className="text-xs font-semibold text-gray-300">{t('settings.backup')}</p>
                <div className="flex gap-2">
                  <button
                    onClick={() => void handleExportTags()}
                    disabled={!onExportTags}
                    className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-gray-200 border border-gray-700 rounded-lg text-xs font-bold transition-all active:scale-[0.98]"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {t('settings.exportTags')}
                  </button>
                  <button
                    onClick={() => void handleImportTags()}
                    disabled={!onImportTags}
                    className="flex-1 flex items-center justify-center gap-2 px-3 py-2 bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-gray-200 border border-gray-700 rounded-lg text-xs font-bold transition-all active:scale-[0.98]"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    {t('settings.importTags')}
                  </button>
                </div>
                <p className="text-[10px] text-gray-500 px-1 leading-relaxed">
                  {t('settings.backupDesc')}
                </p>
                {backupMessage && (
                  <p
                    className={`text-[10px] px-1 leading-relaxed ${
                      backupMessage.error ? 'text-red-400' : 'text-emerald-400'
                    }`}
                  >
                    {backupMessage.text}
                  </p>
                )}
              </div>
            </div>

            <div className="pt-2 space-y-2">
              <div className="px-3 py-2 bg-red-500/10 border border-red-500/20 rounded-lg">
                <p className="text-[10px] text-red-400 font-bold flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" />
                  {t('settings.dangerZone')}
                </p>
                <p className="text-[9px] text-red-500/70 mt-0.5">{t('settings.dangerZoneDesc')}</p>
              </div>
              <button
                onClick={onClear}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-red-500/5 hover:bg-red-500/20 text-red-500/60 hover:text-red-400 border border-red-500/10 hover:border-red-500/30 rounded-xl text-sm font-bold transition-all active:scale-[0.98]"
              >
                <Trash2 className="w-4 h-4" />
                {t('settings.clear')}
              </button>
            </div>
          </div>

          <div className="h-px bg-gray-800" />

          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <label className="text-sm font-semibold text-gray-300">{t('settings.appInfo')}</label>
              {version && <span className="text-[10px] text-gray-500 font-mono">v{version}</span>}
            </div>

            <div className="bg-gray-950/50 rounded-xl border border-gray-800 overflow-hidden">
              <div className="p-4 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-gray-300 font-medium">{t('settings.manual')}</p>
                  <p className="text-[10px] text-gray-500 mt-0.5">{t('settings.manualDesc')}</p>
                </div>
                <button
                  onClick={() => window.api.openExternal(MANUAL_URL)}
                  className="flex items-center gap-2 px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 text-xs font-bold rounded-lg border border-gray-700 transition-all active:scale-95 whitespace-nowrap"
                >
                  <BookOpen size={14} />
                  {t('settings.openManual')}
                </button>
              </div>
            </div>

            <div className="bg-gray-950/50 rounded-xl border border-gray-800 overflow-hidden">
              <div className="p-4 flex items-center justify-between">
                <div>
                  <p className="text-sm text-gray-300 font-medium">
                    {t('settings.softwareUpdates')}
                  </p>
                  <p className="text-[10px] text-gray-500 mt-0.5">
                    {updateStatus?.storeManaged
                      ? t('settings.updateStatus.storeManaged')
                      : t('settings.softwareUpdatesDesc')}
                  </p>
                </div>
                {!updateStatus?.storeManaged && (
                  <button
                    onClick={onCheckForUpdates}
                    disabled={updateStatus?.checking}
                    className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-gray-300 text-xs font-bold rounded-lg border border-gray-700 transition-all active:scale-95"
                  >
                    {updateStatus?.checking ? (
                      <RefreshCw className="w-3 h-3 animate-spin" />
                    ) : (
                      t('settings.checkUpdates')
                    )}
                  </button>
                )}
              </div>

              {updateStatus?.available && (
                <div className="px-4 py-3 bg-indigo-500/10 border-t border-indigo-500/20 flex items-center gap-3">
                  <div className="p-2 bg-indigo-500/20 rounded-lg">
                    <Download className="w-4 h-4 text-indigo-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-xs text-indigo-300 font-bold">
                      {t('settings.updateStatus.newVersion')}
                      {updateStatus.info?.version}
                    </p>
                    <p className="text-[9px] text-indigo-400/70 truncate">
                      {t('settings.updateStatus.download')}
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      if (updateStatus.downloaded) onInstallUpdate?.()
                      else if (onDownloadUpdate) onDownloadUpdate()
                      else window.api.openExternal(RELEASES_URL)
                    }}
                    disabled={updateStatus.downloading}
                    className="px-3 py-1 bg-indigo-500 hover:bg-indigo-400 disabled:opacity-60 text-white text-[10px] font-bold rounded-md shadow-lg shadow-indigo-500/20 transition-all active:scale-95 whitespace-nowrap"
                  >
                    {updateStatus.downloaded
                      ? t('settings.updateBanner.restart')
                      : updateStatus.downloading
                        ? t('settings.updateBanner.downloading', {
                            percent: Math.round(updateStatus.downloadPercent ?? 0),
                          })
                        : t('settings.updateStatus.getUpdate')}
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="px-6 py-4 bg-gray-950/50 border-t border-gray-800 flex justify-end">
          <button
            onClick={onClose}
            className="px-5 py-2 bg-gray-800 hover:bg-gray-700 text-white text-sm font-bold rounded-xl transition-all active:scale-95"
          >
            {t('common.cancel')}
          </button>
        </div>
      </div>
    </div>
  )
}
