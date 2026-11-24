import { Bookmark, ChevronLeft, ChevronRight, Download, X } from 'lucide-react'
import { cn } from '../lib/cn'
import { IconButton } from './Button'

export function ReaderToolbar({
  page,
  pages,
  onPrev,
  onNext,
  onClose,
  bookmarked,
  onBookmark,
  onDownload,
  className,
}: {
  page: number
  pages: number
  onPrev?: () => void
  onNext?: () => void
  onClose?: () => void
  bookmarked?: boolean
  onBookmark?: () => void
  onDownload?: () => void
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
        <IconButton label="Previous page" size="sm" onClick={onPrev} disabled={page <= 1}>
          <ChevronLeft size={15} aria-hidden />
        </IconButton>
        <span className="min-w-[62px] text-center font-mono text-caption tabular-nums text-ink-soft">
          {page} / {pages}
        </span>
        <IconButton label="Next page" size="sm" onClick={onNext} disabled={page >= pages}>
          <ChevronRight size={15} aria-hidden />
        </IconButton>
      </div>

      <div className="flex items-center gap-0.5">
        <IconButton label="Smaller text" size="sm">
          <span className="font-mono text-eyebrow leading-none">A−</span>
        </IconButton>
        <IconButton label="Larger text" size="sm">
          <span className="font-mono text-meta leading-none">A+</span>
        </IconButton>
      </div>

      <div className="flex items-center gap-0.5">
        <IconButton
          label={bookmarked ? 'Remove bookmark' : 'Bookmark page'}
          size="sm"
          onClick={onBookmark}
          className={bookmarked ? 'text-accent' : undefined}
        >
          <Bookmark size={14} fill={bookmarked ? 'currentColor' : 'none'} aria-hidden />
        </IconButton>
        <IconButton label="Download file" size="sm" onClick={onDownload}>
          <Download size={14} aria-hidden />
        </IconButton>
        {onClose && (
          <IconButton label="Close reader" size="sm" onClick={onClose}>
            <X size={15} aria-hidden />
          </IconButton>
        )}
      </div>
    </div>
  )
}
