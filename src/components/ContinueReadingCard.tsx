import { Play } from 'lucide-react'
import type { LibraryBook } from '../lib/books'
import { BookCover } from './BookCover'
import { ProgressBar } from './Progress'

export function ContinueReadingCard({
  book,
  onOpen,
  className,
}: {
  book: LibraryBook
  onOpen?: () => void
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Continue ${book.title}`}
      className={
        'group flex w-full items-center gap-3 rounded-2xl bg-paper/70 p-2.5 text-left ring-1 ring-inset ring-line/80 transition-colors duration-base hover:bg-paper hover:ring-opal ' +
        (className ?? '')
      }
    >
      <BookCover book={book} className="h-[74px]" progress />
      <span className="flex min-w-0 flex-1 flex-col gap-2">
        <span className="font-mono text-eyebrow uppercase tracking-caps text-ink-muted">
          {Math.round(book.progress * 100)}%
        </span>
        <ProgressBar value={book.progress} />
      </span>
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-jet/60 text-accent transition-colors duration-base dark:bg-jet/[0.16] group-hover:bg-accent group-hover:text-on-accent">
        <Play size={11} fill="currentColor" aria-hidden />
      </span>
    </button>
  )
}
