import { useState, type CSSProperties } from 'react'
import type { LibraryBook } from '../lib/books'
import { cn } from '../lib/cn'
import { CoverArt } from './CoverArt'

type BookCoverProps = {
  book: LibraryBook
  /** The book's own jacket (same-origin). The generated art stays behind it as the fallback. */
  coverSrc?: string
  className?: string
  /** Size set by the caller (the shelf sizes covers in px so it can pack rows). */
  style?: CSSProperties
  progress?: boolean
  interactive?: boolean
  onClick?: () => void
  alt?: string
}

/**
 * The generated jacket, with the book's own cover on top when there is one.
 * If the image 401s, 404s or never loads, the generated jacket is already
 * there: no empty box, no layout shift (ADR-0019).
 */
export function BookCover({
  book,
  coverSrc,
  className,
  style,
  progress,
  interactive,
  onClick,
  alt,
}: BookCoverProps) {
  const [failed, setFailed] = useState(false)

  const base = cn(
    'relative block aspect-cover shrink-0 overflow-hidden rounded-[3px] text-left shadow-book ring-1 ring-black/[0.07] dark:ring-white/[0.08]',
    interactive && 'transition-transform duration-slow ease-soft hover:-translate-y-1.5',
    onClick && 'cursor-pointer',
    className,
  )

  const art = (
    <>
      <CoverArt book={book} progress={progress} />
      {coverSrc && !failed && (
        <img
          src={coverSrc}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setFailed(true)}
          className="absolute inset-0 h-full w-full object-cover"
        />
      )}
    </>
  )

  if (!onClick) {
    return <div className={base} style={style}>{art}</div>
  }

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={alt ?? `Open ${book.title}`}
      className={base}
      style={style}
    >
      {art}
    </button>
  )
}
