import { Check, ImageIcon } from 'lucide-react'
import { Image as ImageType } from '../../types'
import { VirtuosoGrid } from 'react-virtuoso'
import { forwardRef, type HTMLAttributes } from 'react'
import { useTranslation } from 'react-i18next'
import { mediaUrl } from '../../lib/media'
import { startDrag } from '../../lib/ipc'

interface ImageGridProps {
  images: ImageType[]
  onImageClick: (index: number) => void
  loadMore?: () => void
  hasMore?: boolean
  /** 先読みのために、いま描画している範囲を知らせる */
  onRangeChange?: (startIndex: number, endIndex: number) => void
  /** 複数選択中の画像 ID */
  selectedIds?: number[]
  /** Ctrl / Shift クリック。渡さないと普通のクリックだけになる */
  onSelect?: (index: number, mode: 'toggle' | 'range') => void
}

const GridContainer = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ style, children, ...props }, ref) => (
    <div
      {...props}
      ref={ref}
      style={style}
      className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-8 gap-4 p-4"
    >
      {children}
    </div>
  )
)

const ItemContainer = ({ children, ...props }: HTMLAttributes<HTMLDivElement>) => (
  <div {...props} className="aspect-square">
    {children}
  </div>
)

export const ImageGrid = ({
  images,
  onImageClick,
  loadMore,
  hasMore,
  onRangeChange,
  selectedIds,
  onSelect,
}: ImageGridProps) => {
  const { t } = useTranslation()

  const handleDragStart = (e: React.DragEvent, filepath: string) => {
    e.preventDefault()
    startDrag(filepath)
  }

  if (images.length === 0) {
    return (
      <div className="flex-1 h-full flex flex-col items-center justify-center text-gray-600 space-y-4 animate-in fade-in zoom-in duration-500">
        <div className="p-6 rounded-full bg-gray-900/50 border border-gray-800 shadow-inner">
          <ImageIcon className="w-12 h-12 text-gray-700" />
        </div>
        <div className="text-center">
          <p className="text-sm font-medium text-gray-500">{t('gallery.noImages')}</p>
          <p className="text-xs text-gray-600 mt-1">{t('gallery.noImagesHint')}</p>
        </div>
      </div>
    )
  }

  return (
    <VirtuosoGrid
      style={{ height: '100%' }}
      totalCount={images.length}
      endReached={() => {
        if (hasMore && loadMore) {
          loadMore()
        }
      }}
      overscan={200}
      rangeChanged={({ startIndex, endIndex }) => onRangeChange?.(startIndex, endIndex)}
      components={{
        List: GridContainer,
        Item: ItemContainer,
      }}
      itemContent={(index) => {
        const img = images[index]
        const selected = selectedIds?.includes(img.id) ?? false
        const fileName = img.filepath.split(/[\\\/]/).pop() ?? ''
        return (
          <button
            type="button"
            aria-label={fileName}
            aria-pressed={onSelect ? selected : undefined}
            title={fileName}
            onClick={(e) => {
              if (!onSelect) return onImageClick(index)
              if (e.ctrlKey || e.metaKey) onSelect(index, 'toggle')
              else if (e.shiftKey) onSelect(index, 'range')
              else onImageClick(index)
            }}
            draggable="true"
            onDragStart={(e) => handleDragStart(e, img.filepath)}
            className={`w-full h-full relative group bg-gray-900 rounded-xl overflow-hidden cursor-pointer border shadow-lg transition-all duration-300 active:scale-95 text-left ${
              selected
                ? 'border-indigo-500 ring-2 ring-indigo-500/60'
                : 'border-gray-800 hover:border-indigo-500/50 hover:shadow-indigo-500/10'
            }`}
          >
            <img
              src={mediaUrl(img.filepath, 'thumb')}
              alt=""
              className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-110"
              loading="lazy"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-all duration-300 flex flex-col justify-end p-3">
              <p className="text-[10px] text-gray-300 truncate font-medium">{fileName}</p>
            </div>
            {selected && (
              <div className="absolute top-2 left-2 w-5 h-5 rounded-md bg-indigo-600 text-white flex items-center justify-center shadow">
                <Check className="w-3.5 h-3.5" />
              </div>
            )}
            {!img.processed && (
              <div className="absolute top-2 right-2 w-2 h-2 bg-indigo-500 rounded-full shadow-[0_0_8px_rgba(99,102,241,0.8)] animate-pulse" />
            )}
          </button>
        )
      }}
    />
  )
}
