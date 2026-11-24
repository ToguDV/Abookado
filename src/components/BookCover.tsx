import type { LibraryBook } from '../lib/books'
import { cn } from '../lib/cn'
import { CoverArt } from './CoverArt'

type BookCoverProps = {
  book: LibraryBook
  className?: string
  progress?: boolean
  interactive?: boolean
  onClick?: () => void
  alt?: string
}

export function BookCover({ book, className, progress, interactive, onClick, alt }: BookCoverProps) {
  const base = cn(
    'relative block aspect-cover shrink-0 overflow-hidden rounded-[3px] text-left shadow-book ring-1 ring-black/[0.07] dark:ring-white/[0.08]',
    interactive && 'transition-transform duration-slow ease-soft hover:-translate-y-1.5',
    onClick && 'cursor-pointer',
    className,
  )

  if (!onClick) {
    return (
      <div className={base}>
        <CoverArt book={book} progress={progress} />
      </div>
    )
  }

  return (
    <button type="button" onClick={onClick} aria-label={alt ?? `Open ${book.title}`} className={base}>
      <CoverArt book={book} progress={progress} />
    </button>
  )
}
