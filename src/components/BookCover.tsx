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
  /** Show the reading rail on the jacket. It renders only when the book has progress. */
  progress?: boolean
  interactive?: boolean
  onClick?: () => void
  alt?: string
}

/**
 * The reading rail on the jacket's bottom edge. The track is the dark scrim and
 * the fill the cover paper, so the pair keeps its contrast whatever the jacket
 * underneath: a light cover gets a dark trough, a dark one a paper sliver. The
 * hairline ring keeps the pill's silhouette on a white jacket (ADR-0032).
 */
function ReadingRail({ value }: { value: number }) {
  const filled = Math.min(100, Math.max(0, value * 100))

  return (
    <span
      aria-hidden
      className="absolute inset-x-1.5 bottom-1.5 h-1 overflow-hidden rounded-full bg-scrim/55 ring-1 ring-scrim/40"
    >
      <span className="block h-full rounded-full bg-cover-paper" style={{ width: `${filled}%` }} />
    </span>
  )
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
      <CoverArt book={book} />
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
      {/* last, so a jacket image cannot paint over the rail */}
      {progress && book.progress > 0 && <ReadingRail value={book.progress} />}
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
