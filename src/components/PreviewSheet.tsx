import { Maximize2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { LibraryBook } from '../lib/books'
import { cn } from '../lib/cn'
import { BookPage } from './BookPage'
import { FileBadge } from './FileBadge'
import { IconButton } from './Button'
import { ReaderToolbar } from './ReaderToolbar'

export function PreviewSheet({
  book,
  compact,
  onClose,
  onExpand,
  keyboard,
  className,
}: {
  book: LibraryBook
  compact?: boolean
  onClose?: () => void
  onExpand?: () => void
  keyboard?: boolean
  className?: string
}) {
  const [page, setPage] = useState(1)
  const [bookmarked, setBookmarked] = useState(false)
  const pages = book.pages

  useEffect(() => {
    if (!keyboard) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose?.()
      if (event.key === 'ArrowRight') setPage((value) => Math.min(pages, value + 1))
      if (event.key === 'ArrowLeft') setPage((value) => Math.max(1, value - 1))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [keyboard, onClose, pages])

  return (
    <div
      className={cn(
        'flex w-full flex-col gap-2 rounded-[18px] bg-shell p-2.5 ring-1 ring-inset ring-line/80',
        className,
      )}
    >
      <header className="flex items-center gap-2.5 px-1 py-0.5">
        <h3
          className={cn(
            'min-w-0 truncate font-display tracking-[-0.01em] text-ink',
            compact ? 'text-[15px]' : 'text-[17px]',
          )}
        >
          {book.title}
        </h3>
        <FileBadge format={book.format} size="sm" />
        <span className="ml-auto font-mono text-[9px] uppercase tracking-[0.14em] text-ink-muted">
          {book.year} · {book.pages}p
        </span>
        {onExpand && (
          <IconButton label="Open full reader" size="sm" variant="outline" onClick={onExpand}>
            <Maximize2 size={12} aria-hidden />
          </IconButton>
        )}
        {onClose && (
          <IconButton label="Close reader" size="sm" variant="outline" onClick={onClose}>
            <span aria-hidden className="text-[13px] leading-none">
              ×
            </span>
          </IconButton>
        )}
      </header>

      <div
        className={cn(
          'flex items-stretch justify-center overflow-hidden rounded-xl bg-canvas/70 px-2',
          compact ? 'py-4' : 'py-5 md:px-6',
        )}
      >
        <div
          className={cn(
            'flex items-stretch',
            compact
              ? 'h-[320px]'
              : 'h-[min(60vh,calc((100vw_-_64px)*1.414))] md:h-[min(54vh,520px,calc(((100vw_-_96px)/2)*1.414))]',
          )}
        >
          <BookPage book={book} number={page} className="rounded-[3px] md:rounded-l-[3px] md:rounded-r-none" />
          <span
            aria-hidden
            className="hidden w-[3px] bg-shell shadow-[inset_1px_0_0_rgba(43,49,39,0.12),inset_-1px_0_0_rgba(255,255,255,0.7)] md:block"
          />
          <BookPage
            book={book}
            number={page + 1}
            className="max-md:hidden md:rounded-r-[3px]"
          />
        </div>
      </div>

      <ReaderToolbar
        page={page}
        pages={pages}
        onPrev={() => setPage((value) => Math.max(1, value - 1))}
        onNext={() => setPage((value) => Math.min(pages, value + 1))}
        bookmarked={bookmarked}
        onBookmark={() => setBookmarked((value) => !value)}
        onClose={onClose}
      />
    </div>
  )
}
