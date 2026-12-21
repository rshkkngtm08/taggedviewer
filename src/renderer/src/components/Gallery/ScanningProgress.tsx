import { Loader2 } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { etaParts, estimateTaggingRemainingMs } from '../../lib/eta'

interface ScanningProgressProps {
  current: number
  total: number
  phase?: 'scanning' | 'tagging' | 'indexing'
}

export const ScanningProgress = ({ current, total, phase = 'scanning' }: ScanningProgressProps) => {
  const { t } = useTranslation()
  const progress = total > 0 ? (current / total) * 100 : 0
  const title =
    phase === 'tagging'
      ? t('gallery.tagging')
      : phase === 'indexing'
        ? t('gallery.indexing')
        : t('gallery.scanning')

  // タグ付け中は残り枚数と、実測ペース (1 枚約 0.4 秒) からの目安時間を出す
  const remaining = Math.max(0, total - current)
  const showEta = phase === 'tagging' && total > 0 && remaining > 0
  const eta = etaParts(estimateTaggingRemainingMs(remaining))

  return (
    <div className="fixed bottom-6 right-6 z-40 animate-in slide-in-from-bottom-10 duration-500">
      <div className="bg-gray-900/90 backdrop-blur-md border border-indigo-500/30 p-4 rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.5)] flex items-center gap-4 min-w-[280px]">
        <div className="relative flex items-center justify-center">
          <Loader2 className="w-10 h-10 text-indigo-500 animate-spin" />
          <span className="absolute text-[10px] font-black text-indigo-400">
            {Math.round(progress)}%
          </span>
        </div>
        <div className="flex-1">
          <div className="flex justify-between items-end mb-1.5">
            <p className="text-xs font-black text-white uppercase tracking-tighter">{title}</p>
            <p className="text-[10px] font-mono text-gray-500">
              {current} / {total}
            </p>
          </div>
          <div className="w-full h-1.5 bg-gray-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-indigo-600 to-indigo-400 transition-all duration-500 ease-out shadow-[0_0_10px_rgba(99,102,241,0.5)]"
              style={{ width: `${progress}%` }}
            />
          </div>
          {showEta && (
            <p className="text-[10px] text-gray-400 mt-1.5">
              {t('gallery.etaLine', {
                remaining: remaining.toLocaleString(),
                time: t(eta.key, eta.params ?? {}),
              })}
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
