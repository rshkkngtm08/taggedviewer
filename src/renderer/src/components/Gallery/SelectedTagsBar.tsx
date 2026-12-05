import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { TagFilter } from '../../types'
import type { TagMode } from '../../hooks/useLibraryData'

interface SelectedTagsBarProps {
  filter: TagFilter
  onRemoveTag: (mode: TagMode, tag: string) => void
  onClearAll: () => void
}

const MODES: { mode: TagMode; label: string; chip: string; dot: string }[] = [
  {
    mode: 'all',
    label: 'gallery.filterAll',
    chip: 'bg-indigo-500/20 border-indigo-500/30 text-indigo-300',
    dot: 'text-indigo-400',
  },
  {
    mode: 'any',
    label: 'gallery.filterAny',
    chip: 'bg-sky-500/20 border-sky-500/30 text-sky-300',
    dot: 'text-sky-400',
  },
  {
    mode: 'none',
    label: 'gallery.filterNone',
    chip: 'bg-red-500/20 border-red-500/30 text-red-300',
    dot: 'text-red-400',
  },
]

export const SelectedTagsBar = ({ filter, onRemoveTag, onClearAll }: SelectedTagsBarProps) => {
  const { t } = useTranslation()
  const isEmpty = filter.all.length + filter.any.length + filter.none.length === 0
  if (isEmpty) return null

  return (
    <div className="flex flex-wrap items-center gap-2 p-4 bg-gray-900/50 border-b border-gray-800">
      <span className="text-xs font-medium text-gray-500 mr-2">{t('gallery.filters')}</span>
      {MODES.map(({ mode, label, chip, dot }) => {
        if (filter[mode].length === 0) return null
        return (
          <div key={mode} className="flex items-center gap-2">
            <span className={`text-[10px] font-bold uppercase tracking-widest ${dot}`}>
              {t(label)}
            </span>
            {filter[mode].map((tag) => (
              <div
                key={`${mode}:${tag}`}
                className={`flex items-center gap-1.5 pl-3 pr-2 py-1.5 border rounded-full group transition-colors ${chip}`}
              >
                <span className="text-xs font-medium">{tag}</span>
                <button
                  onClick={() => onRemoveTag(mode, tag)}
                  aria-label={`${t('gallery.removeFilter')} ${tag}`}
                  className="p-0.5 rounded-full hover:bg-white/10 transition-colors"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        )
      })}
      <button
        onClick={onClearAll}
        className="ml-auto text-xs text-gray-500 hover:text-gray-300 transition-colors"
      >
        {t('gallery.clearAll')}
      </button>
    </div>
  )
}
