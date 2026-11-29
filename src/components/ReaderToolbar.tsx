import { Bookmark, ChevronLeft, ChevronRight, Download, X } from 'lucide-react'
import { cn } from '../lib/cn'
import { IconButton } from './Button'

export function ReaderToolbar({
  page,
  pages,
  counter,
  unit = 'page',
  canPrev,
  canNext,
  onPrev,
  onNext,
  onClose,
  bookmarked,
  onBookmark,
  onDownload,
  onDecrease,
  onIncrease,
  scaleLabel = 'text',
  className,
}: {
  page: number
  pages: number
  /** Overrides the counter, e.g. `62%` for EPUB locations or `12 / 240` for PDF pages. */
  counter?: string
  /** The noun used by the previous/next labels. */
  unit?: string
  /** `true` means a turn is possible; only `false` disables the arrow. */
  canPrev?: boolean
  canNext?: boolean
  onPrev?: () => void
  onNext?: () => void
  onClose?: () => void
  bookmarked?: boolean
  onBookmark?: () => void
  onDownload?: () => void
  onDecrease?: () => void
  onIncrease?: () => void
  /** What the A−/A+ buttons change: text size, or PDF zoom. */
  scaleLabel?: string
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex items-center justify-between gap-2 rounded-full bg-paper px-1.5 py-1 ring-1 ring-inset ring-line/80',
        className,
      )}
    >
      <div className="flex items-center gap-0.5">
        <IconButton
          label={`Previous ${unit}`}
          size="sm"
          onClick={onPrev}
          disabled={!onPrev || canPrev === false || (canPrev === undefined && page <= 1)}
        >
          <ChevronLeft size={15} aria-hidden />
        </IconButton>
        <span className="min-w-[62px] text-center font-mono text-caption tabular-nums text-ink-soft">
          {counter ?? `${page} / ${pages}`}
        </span>
        <IconButton
          label={`Next ${unit}`}
          size="sm"
          onClick={onNext}
          disabled={!onNext || canNext === false || (canNext === undefined && page >= pages)}
        >
          <ChevronRight size={15} aria-hidden />
        </IconButton>
      </div>

      <div className="flex items-center gap-0.5">
        <IconButton
          label={`Smaller ${scaleLabel}`}
          size="sm"
          onClick={onDecrease}
          disabled={!onDecrease}
        >
          <span className="font-mono text-eyebrow leading-none">A−</span>
        </IconButton>
        <IconButton
          label={`Larger ${scaleLabel}`}
          size="sm"
          onClick={onIncrease}
          disabled={!onIncrease}
        >
          <span className="font-mono text-meta leading-none">A+</span>
        </IconButton>
      </div>

      <div className="flex items-center gap-0.5">
        {onBookmark && (
          <IconButton
            label={bookmarked ? 'Remove bookmark' : 'Bookmark page'}
            size="sm"
            onClick={onBookmark}
            className={bookmarked ? 'text-accent' : undefined}
          >
            <Bookmark size={14} fill={bookmarked ? 'currentColor' : 'none'} aria-hidden />
          </IconButton>
        )}
        {onDownload && (
          <IconButton label="Download file" size="sm" onClick={onDownload}>
            <Download size={14} aria-hidden />
          </IconButton>
        )}
        {onClose && (
          <IconButton label="Close reader" size="sm" onClick={onClose}>
            <X size={15} aria-hidden />
          </IconButton>
        )}
      </div>
    </div>
  )
}
