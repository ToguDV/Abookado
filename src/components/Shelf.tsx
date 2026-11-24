import { ArrowRight } from 'lucide-react'
import type { LibraryBook } from '../lib/books'
import { cn } from '../lib/cn'
import { BookCover } from './BookCover'

const heights = ['h-[144px]', 'h-[160px]', 'h-[138px]', 'h-[154px]', 'h-[166px]', 'h-[142px]', 'h-[150px]', 'h-[158px]']

export function Shelf({
  title,
  books,
  onOpen,
  action,
  progress,
  className,
}: {
  title: string
  books: LibraryBook[]
  onOpen?: (book: LibraryBook) => void
  action?: boolean
  progress?: boolean
  className?: string
}) {
  return (
    <section className={cn('w-full', className)}>
      <header className="mb-3 flex items-baseline justify-between gap-4 px-0.5">
        <h3 className="font-display text-[16px] leading-none tracking-[-0.01em] text-ink">{title}</h3>
        {action && (
          <button
            type="button"
            className="inline-flex h-7 items-center gap-1 text-[11px] text-ink-muted transition-colors duration-300 hover:text-accent"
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
            className={cn(heights[index % heights.length], 'shrink-0')}
            progress={progress}
            interactive
            onClick={onOpen ? () => onOpen(book) : undefined}
          />
        ))}
      </div>

      <div aria-hidden className="mt-0">
        <div className="h-[2px] bg-plank-top shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]" />
        <div className="h-[9px] bg-plank shadow-[0_16px_20px_-18px_rgba(20,26,20,0.7)]" />
      </div>
    </section>
  )
}
