import { ArrowRight } from 'lucide-react'
import type { LibraryBook } from '../lib/books'
import { cn } from '../lib/cn'
import { BookCover } from './BookCover'

const heights = ['h-[144px]', 'h-[160px]', 'h-[138px]', 'h-[154px]', 'h-[166px]', 'h-[142px]', 'h-[150px]', 'h-[158px]']

/** A book on a shelf: the sheet's identity plus the jacket the file carries, when it has one. */
export type ShelfBook = LibraryBook & { coverSrc?: string }

export function Shelf({
  title,
  books,
  onOpen,
  action,
  onAction,
  progress,
  className,
}: {
  title: string
  books: ShelfBook[]
  onOpen?: (book: LibraryBook) => void
  /** Show the "Full shelf" link. It renders only together with `onAction`. */
  action?: boolean
  onAction?: () => void
  progress?: boolean
  className?: string
}) {
  return (
    <section className={cn('w-full', className)}>
      <header className="mb-3 flex items-baseline justify-between gap-4 px-0.5">
        <h3 className="font-display text-lead leading-none tracking-snug text-ink">{title}</h3>
        {action && onAction && (
          <button
            type="button"
            onClick={onAction}
            className="inline-flex h-7 items-center gap-1 text-meta text-ink-muted transition-colors duration-base hover:text-accent"
          >
            Full shelf
            <ArrowRight size={12} aria-hidden />
          </button>
        )}
      </header>

      <div className="no-scrollbar flex items-end gap-3.5 overflow-x-auto px-0.5 pb-0 pt-2">
        {books.map((book, index) => (
          <BookCover
            key={book.id}
            book={book}
            coverSrc={book.coverSrc}
            className={cn(heights[index % heights.length], 'shrink-0')}
            progress={progress}
            interactive
            onClick={onOpen ? () => onOpen(book) : undefined}
          />
        ))}
      </div>

      <div aria-hidden className="mt-0">
        <div className="h-[2px] bg-plank-top shadow-shelf-top" />
        <div className="h-[9px] bg-plank shadow-shelf" />
      </div>
    </section>
  )
}
