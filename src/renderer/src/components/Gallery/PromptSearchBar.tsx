import { Search, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

interface PromptSearchBarProps {
  value: string
  onChange: (value: string) => void
  /** 検索中の結果の総数 */
  total: number
  active: boolean
}

export const PromptSearchBar = ({ value, onChange, total, active }: PromptSearchBarProps) => {
  const { t } = useTranslation()

  return (
    <div className="relative flex items-center">
      <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 pointer-events-none" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('gallery.promptSearchPlaceholder')}
        aria-label={t('gallery.promptSearchPlaceholder')}
        className="w-60 bg-gray-900/60 border border-gray-800 focus:border-indigo-500/50 text-xs text-gray-200 rounded-xl pl-9 pr-20 py-1.5 outline-none transition-colors placeholder:text-gray-600"
      />
      {active && (
        <span className="absolute right-8 text-[10px] text-indigo-400 font-mono pointer-events-none">
          {t('gallery.promptSearchCount', { count: total })}
        </span>
      )}
      {value.length > 0 && (
        <button
          onClick={() => onChange('')}
          aria-label={t('gallery.promptSearchClear')}
          title={t('gallery.promptSearchClear')}
          className="absolute right-2 p-0.5 text-gray-500 hover:text-white transition-colors"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  )
}
