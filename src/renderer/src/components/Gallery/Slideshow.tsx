import { useState, useEffect, useRef, useCallback } from 'react'
import {
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  X,
  Info,
  Shuffle,
  Repeat,
  Clock,
  HelpCircle,
} from 'lucide-react'
import { Image as ImageType } from '../../types'
import { useTranslation } from 'react-i18next'
import { mediaUrl } from '../../lib/media'
import { useImageMetadata } from '../../hooks/useImageMetadata'
import { shuffledOrder } from '../../lib/shuffle'
import { isTypingTarget } from '../../lib/keyboard'
import { ipc } from '../../lib/ipc'

interface SlideshowProps {
  images: ImageType[]
  startIndex: number
  onClose: () => void
  onImageClick: (index: number) => void
}

export const Slideshow = ({ images, startIndex, onClose, onImageClick }: SlideshowProps) => {
  const { t } = useTranslation()
  const [currentIndex, setCurrentIndex] = useState(startIndex)
  const [isPlaying, setIsPlaying] = useState(true)
  const [intervalSeconds, setIntervalSeconds] = useState(5)
  const [playOrder, setPlayOrder] = useState<'normal' | 'random'>('normal')
  const [isLoop, setIsLoop] = useState(true)
  const [showInfo, setShowInfo] = useState(false)
  const [showShortcuts, setShowShortcuts] = useState(false)
  const [isControlsVisible, setIsControlsVisible] = useState(true)

  // Random playback history / order
  const [shuffle, setShuffle] = useState<{ order: number[]; position: number } | null>(null)

  // Keep track of the latest currentIndex using a ref to avoid dependency cycle in shuffle effect
  const currentIndexRef = useRef(currentIndex)
  useEffect(() => {
    currentIndexRef.current = currentIndex
  }, [currentIndex])

  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null)

  const currentImage = images[currentIndex]

  const metadata = useImageMetadata(currentImage?.filepath, showInfo)

  // 前回の再生設定を引き継ぐ
  useEffect(() => {
    let cancelled = false
    ipc.settings
      .get()
      .then((saved) => {
        if (cancelled || !saved) return
        if (typeof saved.slideshowInterval === 'number' && saved.slideshowInterval > 0) {
          setIntervalSeconds(saved.slideshowInterval)
        }
        if (typeof saved.slideshowLoop === 'boolean') setIsLoop(saved.slideshowLoop)
        if (saved.slideshowShuffle === true) setPlayOrder('random')
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  const persistSlideshow = useCallback(
    (patch: {
      slideshowInterval?: number
      slideshowLoop?: boolean
      slideshowShuffle?: boolean
    }) => {
      ipc.settings.set(patch).catch(() => {})
    },
    []
  )

  const togglePlayOrder = () => {
    const next = playOrder === 'normal' ? 'random' : 'normal'
    setPlayOrder(next)
    persistSlideshow({ slideshowShuffle: next === 'random' })
  }

  const toggleLoop = () => {
    const next = !isLoop
    setIsLoop(next)
    persistSlideshow({ slideshowLoop: next })
  }

  // 切り替え時に空白が出ないよう、前後の画像を先に読み込んでおく
  useEffect(() => {
    for (const neighbor of [images[currentIndex + 1], images[currentIndex - 1]]) {
      if (!neighbor) continue
      const preload = new window.Image()
      preload.src = mediaUrl(neighbor.filepath)
    }
  }, [images, currentIndex])

  // Initialize and handle playOrder changes
  useEffect(() => {
    if (playOrder !== 'random') {
      setShuffle(null)
      return
    }
    setShuffle((prev) => {
      // 現在の画像を先頭にして、すぐには切り替わらないようにする
      if (!prev) {
        return { order: shuffledOrder(images.length, currentIndexRef.current), position: 0 }
      }
      // 追加読み込みで枚数が変わっても、再生済みの履歴は捨てない。
      // 新しい画像だけを後ろに混ぜ、今の位置から続けて再生する
      const played = prev.order.slice(0, prev.position + 1).filter((i) => i < images.length)
      const rest = prev.order.slice(prev.position + 1).filter((i) => i < images.length)
      const known = new Set(prev.order)
      const added = shuffledOrder(images.length, -1).filter((i) => !known.has(i))
      if (added.length === 0 && played.length + rest.length === prev.order.length) return prev
      return { order: [...played, ...rest, ...added], position: Math.max(0, played.length - 1) }
    })
  }, [playOrder, images.length])

  // Reset controls hide timer on move
  const handleMouseMove = useCallback(() => {
    setIsControlsVisible(true)
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current)
    controlsTimeoutRef.current = setTimeout(() => {
      setIsControlsVisible(false)
    }, 3000)
  }, [])

  // Navigation Logic
  const handleNext = useCallback(() => {
    if (images.length === 0) return

    if (playOrder === 'random') {
      if (!shuffle || shuffle.order.length === 0) return
      const nextPos = shuffle.position + 1
      if (nextPos >= shuffle.order.length) {
        if (isLoop) {
          // Reshuffle
          const order = shuffledOrder(images.length, -1)
          setShuffle({ order, position: 0 })
          setCurrentIndex(order[0])
        } else {
          setIsPlaying(false)
        }
      } else {
        setShuffle({ order: shuffle.order, position: nextPos })
        setCurrentIndex(shuffle.order[nextPos])
      }
    } else {
      const nextIndex = currentIndex + 1
      if (nextIndex >= images.length) {
        if (isLoop) {
          setCurrentIndex(0)
        } else {
          setIsPlaying(false)
        }
      } else {
        setCurrentIndex(nextIndex)
      }
    }
  }, [currentIndex, images.length, playOrder, shuffle, isLoop])

  const handlePrev = useCallback(() => {
    if (images.length === 0) return

    if (playOrder === 'random') {
      if (!shuffle || shuffle.order.length === 0) return
      const prevPos = shuffle.position - 1
      if (prevPos < 0) {
        if (isLoop) {
          const lastPos = shuffle.order.length - 1
          setShuffle({ order: shuffle.order, position: lastPos })
          setCurrentIndex(shuffle.order[lastPos])
        }
      } else {
        setShuffle({ order: shuffle.order, position: prevPos })
        setCurrentIndex(shuffle.order[prevPos])
      }
    } else {
      const prevIndex = currentIndex - 1
      if (prevIndex < 0) {
        if (isLoop) {
          setCurrentIndex(images.length - 1)
        }
      } else {
        setCurrentIndex(prevIndex)
      }
    }
  }, [currentIndex, images.length, playOrder, shuffle, isLoop])

  // 一定時間で次へ進む。進捗バーは CSS アニメーションに任せる
  useEffect(() => {
    if (!isPlaying) return
    const timer = setTimeout(() => handleNext(), intervalSeconds * 1000)
    return () => clearTimeout(timer)
  }, [isPlaying, intervalSeconds, handleNext])

  // Keyboard Shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (isTypingTarget(document.activeElement)) return

      switch (e.key) {
        case ' ':
          e.preventDefault()
          setIsPlaying((prev) => !prev)
          break
        case 'ArrowLeft':
          handlePrev()
          break
        case 'ArrowRight':
          handleNext()
          break
        case 'Escape':
          onClose()
          break
        case 'i':
        case 'I':
          setShowInfo((prev) => !prev)
          break
        case '?':
          setShowShortcuts((prev) => !prev)
          break
        default:
          break
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    window.addEventListener('mousemove', handleMouseMove)

    return () => {
      window.removeEventListener('keydown', handleKeyDown)
      window.removeEventListener('mousemove', handleMouseMove)
      if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current)
    }
  }, [handleNext, handlePrev, onClose, handleMouseMove])

  if (!currentImage) return null

  return (
    <div className="fixed inset-0 z-50 bg-black flex select-none overflow-hidden animate-in fade-in duration-300">
      {/* Background Dimmer / Image Area */}
      <div
        className="flex-1 flex items-center justify-center p-4 relative cursor-pointer"
        onClick={() => onImageClick(currentIndex)}
      >
        <img
          key={currentImage.filepath}
          src={mediaUrl(currentImage.filepath)}
          className="slideshow-image max-h-full max-w-full object-contain shadow-2xl"
          alt=""
        />

        {/* Top bar (filename & Close) */}
        <div
          className={`absolute top-0 left-0 right-0 p-6 bg-gradient-to-b from-black/80 to-transparent flex justify-between items-center transition-all duration-300 z-10 ${
            isControlsVisible
              ? 'opacity-100 translate-y-0'
              : 'opacity-0 -translate-y-4 pointer-events-none'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-baseline gap-3 text-white text-sm font-bold truncate pr-4 max-w-[70%]">
            <span className="font-mono text-xs text-indigo-300 shrink-0">
              {currentIndex + 1} / {images.length}
            </span>
            <span className="truncate">{currentImage.filepath.split(/[\\\/]/).pop()}</span>
          </div>
          <button
            onClick={onClose}
            className="p-2.5 bg-gray-900/60 hover:bg-gray-800 border border-white/10 rounded-full text-white transition-all active:scale-95"
            title={t('slideshow.close')}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Left Arrow */}
        <button
          onClick={(e) => {
            e.stopPropagation()
            handlePrev()
          }}
          aria-label={t('slideshow.prev')}
          className={`absolute left-6 top-1/2 -translate-y-1/2 p-4 bg-black/40 hover:bg-black/60 border border-white/5 text-white rounded-full transition-all duration-300 z-10 ${
            isControlsVisible ? 'opacity-100 scale-100' : 'opacity-0 scale-90 pointer-events-none'
          }`}
        >
          <ChevronLeft className="w-6 h-6" />
        </button>

        {/* Right Arrow */}
        <button
          onClick={(e) => {
            e.stopPropagation()
            handleNext()
          }}
          aria-label={t('slideshow.next')}
          className={`absolute right-6 top-1/2 -translate-y-1/2 p-4 bg-black/40 hover:bg-black/60 border border-white/5 text-white rounded-full transition-all duration-300 z-10 ${
            isControlsVisible ? 'opacity-100 scale-100' : 'opacity-0 scale-90 pointer-events-none'
          }`}
        >
          <ChevronRight className="w-6 h-6" />
        </button>

        {/* Info panel in corner */}
        {showInfo && (
          <div
            className="absolute bottom-28 left-6 p-4 bg-gray-950/80 backdrop-blur-md rounded-2xl border border-white/10 text-white max-w-sm z-10 animate-in slide-in-from-bottom duration-300"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="text-[10px] font-black text-indigo-400 uppercase tracking-wider mb-2">
              {t('viewer.fileInfo')}
            </h4>
            <div className="space-y-1 text-xs text-gray-300">
              <p className="truncate">
                <span className="text-gray-500 font-medium">{t('viewer.path')}:</span>{' '}
                {currentImage.filepath}
              </p>
              {metadata && (
                <>
                  <p>
                    <span className="text-gray-500 font-medium">{t('viewer.resolution')}:</span>{' '}
                    {metadata.width} x {metadata.height}
                  </p>
                  <p>
                    <span className="text-gray-500 font-medium">{t('viewer.format')}:</span>{' '}
                    {metadata.format}
                  </p>
                  <p>
                    <span className="text-gray-500 font-medium">{t('viewer.size')}:</span>{' '}
                    {((metadata.size ?? 0) / 1024 / 1024).toFixed(2)} MB
                  </p>
                </>
              )}
            </div>
          </div>
        )}

        {/* Keyboard shortcuts panel */}
        {showShortcuts && (
          <div
            className="absolute bottom-28 right-6 p-4 bg-gray-950/80 backdrop-blur-md rounded-2xl border border-white/10 text-white max-w-sm z-10 animate-in slide-in-from-bottom duration-300"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="text-[10px] font-black text-indigo-400 uppercase tracking-wider mb-2">
              {t('slideshow.shortcuts')}
            </h4>
            <p className="text-xs text-gray-300">{t('slideshow.shortcutsHint')}</p>
          </div>
        )}

        {/* Bottom Control Bar */}
        <div
          className={`absolute bottom-6 left-1/2 -translate-x-1/2 p-4 bg-gray-950/90 backdrop-blur-md rounded-2xl border border-white/10 flex items-center gap-6 shadow-2xl transition-all duration-300 z-20 ${
            isControlsVisible
              ? 'opacity-100 translate-y-0'
              : 'opacity-0 translate-y-4 pointer-events-none'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Play / Pause */}
          <button
            onClick={() => setIsPlaying(!isPlaying)}
            className="p-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl transition-all active:scale-95"
            title={isPlaying ? t('slideshow.pause') : t('slideshow.play')}
          >
            {isPlaying ? (
              <Pause className="w-5 h-5 fill-white" />
            ) : (
              <Play className="w-5 h-5 fill-white text-white" />
            )}
          </button>

          {/* Shuffle Mode */}
          <button
            onClick={togglePlayOrder}
            className={`p-2.5 rounded-xl border transition-all active:scale-95 ${
              playOrder === 'random'
                ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30'
                : 'text-gray-400 border-white/5 hover:bg-white/5'
            }`}
            title={t('slideshow.order')}
          >
            <Shuffle className="w-4 h-4" />
          </button>

          {/* Loop Mode */}
          <button
            onClick={toggleLoop}
            className={`p-2.5 rounded-xl border transition-all active:scale-95 ${
              isLoop
                ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30'
                : 'text-gray-400 border-white/5 hover:bg-white/5'
            }`}
            title={isLoop ? t('slideshow.loopOn') : t('slideshow.loopOff')}
          >
            <Repeat className="w-4 h-4" />
          </button>

          <div className="h-6 w-px bg-white/10" />

          {/* Interval setting */}
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-gray-500" />
            <select
              value={intervalSeconds}
              onChange={(e) => {
                const seconds = Number(e.target.value)
                setIntervalSeconds(seconds)
                persistSlideshow({ slideshowInterval: seconds })
              }}
              className="bg-gray-900 border border-white/10 text-white text-xs rounded-lg px-2 py-1.5 focus:outline-none focus:border-indigo-500 cursor-pointer"
            >
              {[3, 5, 10, 15, 30].map((s) => (
                <option key={s} value={s}>
                  {s}s
                </option>
              ))}
            </select>
          </div>

          <div className="h-6 w-px bg-white/10" />

          {/* Keyboard shortcuts */}
          <button
            onClick={() => setShowShortcuts((prev) => !prev)}
            aria-label={t('slideshow.shortcuts')}
            title={t('slideshow.shortcuts')}
            className={`p-2.5 rounded-xl border transition-all active:scale-95 ${
              showShortcuts
                ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30'
                : 'text-gray-400 border-white/5 hover:bg-white/5'
            }`}
          >
            <HelpCircle className="w-4 h-4" />
          </button>

          {/* Toggle Info */}
          <button
            onClick={() => setShowInfo(!showInfo)}
            className={`p-2.5 rounded-xl border transition-all active:scale-95 ${
              showInfo
                ? 'bg-indigo-500/20 text-indigo-300 border-indigo-500/30'
                : 'text-gray-400 border-white/5 hover:bg-white/5'
            }`}
            title={t('slideshow.info')}
          >
            <Info className="w-4 h-4" />
          </button>
        </div>

        {/* Progress bar at the very bottom */}
        {isPlaying && (
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-white/10 z-30">
            <div
              key={`${currentIndex}-${intervalSeconds}`}
              className="h-full bg-indigo-500 slideshow-progress"
              style={{ animationDuration: `${intervalSeconds}s` }}
            />
          </div>
        )}
      </div>
    </div>
  )
}
