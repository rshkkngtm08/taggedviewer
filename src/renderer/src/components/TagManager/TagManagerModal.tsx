import { useEffect, useMemo, useState } from 'react'
import { X, Search, Tag as TagIcon, Merge } from 'lucide-react'
import { Virtuoso } from 'react-virtuoso'
import { useTranslation } from 'react-i18next'
import type { Tag } from '../../types'

type RenameResult = { success: boolean; reason?: 'invalid' | 'missing' | 'duplicate' }
type MergeResult = { merged: boolean; moved: number }

interface TagManagerModalProps {
  isOpen: boolean
  onClose: () => void
  tags: Tag[]
  onRename: (tagId: number, name: string) => Promise<RenameResult>
  onMerge: (sourceId: number, targetId: number) => Promise<MergeResult>
  /** 統合・改名が成立したあとに呼ぶ (一覧とタグの再読込) */
  onChanged: () => void
}

export const TagManagerModal = ({
  isOpen,
  onClose,
  tags,
  onRename,
  onMerge,
  onChanged,
}: TagManagerModalProps) => {
  const { t } = useTranslation()
  const [searchTerm, setSearchTerm] = useState('')
  const [sourceId, setSourceId] = useState<number | null>(null)
  const [targetId, setTargetId] = useState<number | null>(null)
  const [merging, setMerging] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!isOpen) return
    setSearchTerm('')
    setSourceId(null)
    setTargetId(null)
    setMerging(false)
    setName('')
    setError(null)
    setBusy(false)
  }, [isOpen])

  const filteredTags = useMemo(() => {
    const term = searchTerm.toLowerCase()
    if (!term) return tags
    return tags.filter((tag) => tag.name.toLowerCase().includes(term))
  }, [tags, searchTerm])

  const source = tags.find((tag) => tag.id === sourceId)
  const target = tags.find((tag) => tag.id === targetId)

  if (!isOpen) return null

  const handlePick = (tag: Tag) => {
    setError(null)
    if (merging) {
      setTargetId(tag.id)
      return
    }
    setSourceId(tag.id)
    setName(tag.name)
    setTargetId(null)
  }

  const handleRename = async () => {
    if (!source || !name.trim() || busy) return
    setBusy(true)
    try {
      const result = await onRename(source.id, name.trim())
      if (!result.success) {
        setError(result.reason ?? 'invalid')
        return
      }
      setError(null)
      onChanged()
    } catch (err) {
      console.error('[TagManagerModal] Failed to rename the tag', err)
      setError('failed')
    } finally {
      setBusy(false)
    }
  }

  const handleMerge = async () => {
    if (!source || !target || busy) return
    setBusy(true)
    try {
      const result = await onMerge(source.id, target.id)
      if (!result.merged) return
      onChanged()
      setMerging(false)
      setTargetId(null)
      setSourceId(null)
      setName('')
    } catch (err) {
      console.error('[TagManagerModal] Failed to merge the tags', err)
      setError('failed')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm">
      <div className="bg-gray-900 border border-gray-800 rounded-xl shadow-2xl w-full max-w-lg flex flex-col max-h-[85vh]">
        <div className="p-4 border-b border-gray-800 flex items-center justify-between shrink-0">
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <TagIcon className="w-5 h-5 text-indigo-500" />
            {t('tagManager.title')}
          </h2>
          <button
            onClick={onClose}
            aria-label={t('tagManager.close')}
            className="text-gray-500 hover:text-white transition-colors p-1 rounded hover:bg-gray-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 flex-1 overflow-hidden flex flex-col space-y-3 min-h-0">
          <div className="relative">
            <Search className="absolute left-2.5 top-2.5 w-4 h-4 text-gray-500 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(event) => setSearchTerm(event.target.value)}
              placeholder={t('tagManager.searchPlaceholder')}
              aria-label={t('tagManager.searchPlaceholder')}
              className="w-full bg-gray-950 border border-gray-800 rounded-lg pl-9 pr-3 py-2 text-sm text-gray-300 focus:outline-none focus:border-indigo-500/50"
            />
          </div>

          <div className="flex-1 min-h-[160px] overflow-hidden border border-gray-800 rounded-lg bg-gray-950/50">
            <Virtuoso
              style={{ height: '100%' }}
              data={filteredTags}
              itemContent={(_, tag) => {
                const isSource = tag.id === sourceId
                const isTarget = tag.id === targetId
                return (
                  <button
                    onClick={() => handlePick(tag)}
                    className={`w-full flex items-center justify-between px-3 py-2 text-sm border-b border-gray-900 transition-colors ${
                      isSource
                        ? 'bg-indigo-500/20 text-indigo-300'
                        : isTarget
                          ? 'bg-sky-500/20 text-sky-300'
                          : 'text-gray-400 hover:bg-gray-900 hover:text-gray-200'
                    }`}
                  >
                    <span className="truncate mr-2">{tag.name}</span>
                    {tag.count !== undefined && (
                      <span className="text-[10px] font-mono text-gray-500 shrink-0">
                        {tag.count}
                      </span>
                    )}
                  </button>
                )
              }}
            />
          </div>

          <div className="space-y-2">
            <label
              htmlFor="tag-manager-name"
              className="text-xs font-medium text-gray-400 uppercase tracking-wider"
            >
              {t('tagManager.nameLabel')}
            </label>
            <div className="flex gap-2">
              <input
                id="tag-manager-name"
                aria-label={t('tagManager.nameLabel')}
                type="text"
                value={name}
                onChange={(event) => setName(event.target.value)}
                disabled={!source || merging}
                className="flex-1 bg-gray-950 border border-gray-800 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-indigo-500/50 disabled:opacity-50"
              />
              <button
                onClick={handleRename}
                disabled={!source || merging || busy || !name.trim() || name === source?.name}
                className="px-3 py-2 rounded-lg text-sm font-bold bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                {t('tagManager.rename')}
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 border-t border-gray-800 pt-3">
            {!merging ? (
              <button
                onClick={() => {
                  setMerging(true)
                  setTargetId(null)
                  setError(null)
                }}
                disabled={!source || busy}
                className="flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium text-gray-300 hover:bg-gray-800 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
              >
                <Merge className="w-4 h-4" />
                {t('tagManager.startMerge')}
              </button>
            ) : (
              <>
                <span className="text-xs text-gray-400 flex-1">
                  {source && target
                    ? t('tagManager.mergeConfirm', { source: source.name, target: target.name })
                    : t('tagManager.pickTarget')}
                </span>
                <button
                  onClick={() => {
                    setMerging(false)
                    setTargetId(null)
                  }}
                  className="px-3 py-2 text-xs text-gray-400 hover:text-white transition-colors"
                >
                  {t('common.cancel')}
                </button>
                <button
                  onClick={handleMerge}
                  disabled={!source || !target || busy}
                  className="px-3 py-2 rounded-lg text-sm font-bold bg-red-600 text-white hover:bg-red-500 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                >
                  {t('tagManager.merge')}
                </button>
              </>
            )}
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-400">
              {t(`tagManager.${error}`)}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
