import { useState } from 'react'
import { CheckSquare, Copy, FolderInput, Minus, RotateCcw, Tag, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

interface SelectionBarProps {
  count: number
  /** コピー / 移動の進捗 (表示中だけ) */
  progress?: { current: number; total: number } | null
  onCancelFileOp?: () => void
  onClear: () => void
  onAddTag: (tagName: string) => Promise<void>
  onRemoveTag: (tagName: string) => Promise<void>
  onRetag: () => Promise<void>
  onCopy: () => Promise<void>
  onMove: () => Promise<void>
}

export const SelectionBar = ({
  count,
  progress,
  onCancelFileOp,
  onClear,
  onAddTag,
  onRemoveTag,
  onRetag,
  onCopy,
  onMove,
}: SelectionBarProps) => {
  const { t } = useTranslation()
  const [tagName, setTagName] = useState('')
  const [busy, setBusy] = useState(false)

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    try {
      await action()
    } finally {
      setBusy(false)
    }
  }

  const applyTag = async (mode: 'add' | 'remove') => {
    const name = tagName.trim()
    if (!name) return
    await run(() => (mode === 'add' ? onAddTag(name) : onRemoveTag(name)))
    setTagName('')
  }

  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 animate-in slide-in-from-bottom-10 duration-300">
      <div className="bg-gray-900/95 backdrop-blur-md border border-indigo-500/30 rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.5)] px-4 py-3 flex items-center gap-3">
        <div className="flex items-center gap-2 text-xs font-bold text-indigo-300 whitespace-nowrap">
          <CheckSquare className="w-4 h-4" />
          {t('selection.count', { count })}
        </div>

        {progress && (
          <>
            <div className="flex items-center gap-2 text-xs text-indigo-300 whitespace-nowrap">
              {t('selection.fileProgress', progress)}
            </div>
            {onCancelFileOp && (
              <button
                onClick={onCancelFileOp}
                className="px-2.5 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-lg text-xs font-bold transition-colors"
              >
                {t('selection.cancelFileOp')}
              </button>
            )}
          </>
        )}

        <div className="w-px h-6 bg-white/10" />

        <div className="relative flex items-center">
          <Tag className="w-3.5 h-3.5 text-gray-500 absolute left-2.5 pointer-events-none" />
          <input
            value={tagName}
            onChange={(e) => setTagName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') applyTag('add')
            }}
            placeholder={t('selection.tagPlaceholder')}
            aria-label={t('selection.tagPlaceholder')}
            disabled={busy}
            className="w-40 bg-gray-950/70 border border-gray-800 focus:border-indigo-500/50 text-xs text-gray-200 rounded-lg pl-8 pr-2 py-1.5 outline-none transition-colors placeholder:text-gray-600 disabled:opacity-50"
          />
        </div>

        <button
          onClick={() => applyTag('add')}
          disabled={busy || tagName.trim().length === 0}
          className="flex items-center gap-1 px-2.5 py-1.5 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:hover:bg-indigo-600 text-white rounded-lg text-xs font-bold transition-all active:scale-95"
        >
          <Tag className="w-3.5 h-3.5" />
          {t('selection.addTag')}
        </button>

        <button
          onClick={() => applyTag('remove')}
          disabled={busy || tagName.trim().length === 0}
          className="flex items-center gap-1 px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 disabled:hover:bg-gray-800 text-gray-200 rounded-lg text-xs font-bold transition-all active:scale-95"
        >
          <Minus className="w-3.5 h-3.5" />
          {t('selection.removeTag')}
        </button>

        <div className="w-px h-6 bg-white/10" />

        <button
          onClick={() => {
            // 何千枚も選んだまま押すと付け直しに長時間かかるので、必ず確認する
            if (!confirm(t('selection.retagConfirm', { count }))) return
            void run(onRetag)
          }}
          disabled={busy}
          title={t('selection.retagHint')}
          className="flex items-center gap-1 px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 text-gray-200 rounded-lg text-xs font-bold transition-all active:scale-95"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          {t('selection.retag')}
        </button>

        <button
          onClick={() => run(onCopy)}
          disabled={busy}
          className="flex items-center gap-1 px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 text-gray-200 rounded-lg text-xs font-bold transition-all active:scale-95"
        >
          <Copy className="w-3.5 h-3.5" />
          {t('selection.copy')}
        </button>

        <button
          onClick={() => run(onMove)}
          disabled={busy}
          className="flex items-center gap-1 px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 disabled:opacity-40 text-gray-200 rounded-lg text-xs font-bold transition-all active:scale-95"
        >
          <FolderInput className="w-3.5 h-3.5" />
          {t('selection.move')}
        </button>

        <button
          onClick={onClear}
          aria-label={t('selection.clear')}
          title={t('selection.clear')}
          className="p-1.5 text-gray-500 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  )
}
