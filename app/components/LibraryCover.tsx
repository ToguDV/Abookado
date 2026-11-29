import { useState } from 'react'
import type { BookSummary } from '../../shared/books.ts'
import { CoverArt } from '../../src/components/CoverArt'
import { cn } from '../../src/lib/cn'
import { coverUrl } from '../lib/api'
import { coverBook } from '../lib/covers'

/**
 * The jacket the design system draws, with the file's own cover on top when
 * the EPUB had one. The image is authenticated like every other route; if it
 * fails, the generated jacket is already behind it.
 */
export function LibraryCover({ book, className }: { book: BookSummary; className?: string }) {
  const [failed, setFailed] = useState(false)

  return (
    <span
      className={cn(
        'relative block aspect-cover overflow-hidden rounded-[3px] shadow-book ring-1 ring-black/[0.07] dark:ring-white/[0.08]',
        className,
      )}
    >
      <CoverArt book={coverBook(book)} />
      {book.hasCover && !failed && (
        <img
          src={coverUrl(book.id)}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
    </span>
  )
}
