import type { BookSummary } from '../../shared/books.ts'
import { Badge } from '../../src/components/Badge'
import { BookCover } from '../../src/components/BookCover'
import { FileBadge } from '../../src/components/FileBadge'
import { coverUrl } from '../lib/api'
import { shelfBook } from '../lib/covers'

export function BookCard({
  book,
  onOpen,
}: {
  book: BookSummary
  onOpen: (book: BookSummary) => void
}) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(book)}
        aria-label={`${book.title}, ${book.authors.join(', ') || 'unknown author'}`}
        className="group flex w-full flex-col gap-2.5 text-left"
      >
        <span className="block transition-transform duration-base ease-soft group-hover:-translate-y-1">
          <BookCover
            book={shelfBook(book)}
            coverSrc={book.hasCover ? coverUrl(book.id) : undefined}
          />
        </span>

        <span className="min-w-0">
          <span className="line-clamp-2 block font-display text-title-sm leading-snug tracking-snug text-ink">
            {book.title}
          </span>
          <span className="mt-0.5 block truncate text-meta text-ink-muted">
            {book.authors.join(', ') || 'Unknown author'}
          </span>
        </span>

        <span className="flex flex-wrap items-center gap-1.5">
          <FileBadge format={book.format} size="sm" />
          {book.needsReview && (
            <Badge size="sm" tone="warning">
              Unclassified
            </Badge>
          )}
        </span>
      </button>
    </li>
  )
}
