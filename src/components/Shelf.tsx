import { ArrowRight } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { LibraryBook } from '../lib/books'
import { cn } from '../lib/cn'
import { BookCover } from './BookCover'

/** The stagger of the rail, in px so the row packer can turn it into a width. */
const heights = [144, 160, 138, 154, 166, 142, 150, 158]

/** Gap between two covers (`gap-1.5`), in px: the packer needs the number too.
 *
 * Tight on purpose. Books on a shelf are packed shoulder to shoulder; a wide
 * gap plus the jacket's own drop shadow reads as cards standing on a table,
 * not as a shelf.
 */
const COVER_GAP = 6

/** A book on a shelf: the sheet's identity plus the jacket the file carries, when it has one. */
export type ShelfBook = LibraryBook & { coverSrc?: string }

type Placed = { book: ShelfBook; index: number }

/** `aspect-cover` is 2/3, so a cover's width follows from the height it renders at. */
function widthOf(index: number) {
  return (heights[index % heights.length] * 2) / 3
}

/**
 * Rows are a packing problem, not a grid: a row holds as many covers as the
 * width allows and the next one starts a new plank. Covers are not one size,
 * so the packer reads each one's width instead of dividing the row evenly.
 */
function packRows(books: ShelfBook[], width: number): Placed[][] {
  const placed = books.map((book, index) => ({ book, index }))
  if (width <= 0) return [placed]

  const rows: Placed[][] = []
  let row: Placed[] = []
  let used = 0

  for (const item of placed) {
    const cover = widthOf(item.index)

    if (row.length > 0 && used + COVER_GAP + cover > width) {
      rows.push(row)
      row = []
      used = 0
    }

    used += (row.length > 0 ? COVER_GAP : 0) + cover
    row.push(item)
  }

  if (row.length > 0) rows.push(row)
  return rows.length > 0 ? rows : [[]]
}

/**
 * The board every row stands on. Three bands, because that is what makes it a
 * board rather than a rule: the top surface in the books' shade, the front face
 * under a lit arris, and the underside in shadow, which casts the drop that
 * lifts the whole shelf off the wall. Dark Vanilla (`--plank`) is the face,
 * where the light lands; the other two are its shade and its underside.
 */
export function ShelfBoard({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn('relative -mt-0.5', className)}>
      {/* the top surface: shaded by the books standing on it, and in front of
          them by those 2 px, so a jacket sits behind the board's lip */}
      <div className="h-1.5 bg-plank-top shadow-shelf-recess" />
      {/* the front face. No highlight on the arris: a light hairline between the
          two faces reads as a gap between two boards, not as one board's edge */}
      <div className="h-3.5 bg-plank" />
      {/* the underside, in shadow, and the drop it casts on the wall */}
      <div className="h-0.5 bg-plank-shade shadow-shelf" />
    </div>
  )
}

export function Shelf({
  title,
  books,
  onOpen,
  action,
  onAction,
  progress,
  rows = false,
  className,
}: {
  title: string
  books: ShelfBook[]
  onOpen?: (book: LibraryBook) => void
  /** Show the "Full shelf" link. It renders only together with `onAction`. */
  action?: boolean
  onAction?: () => void
  progress?: boolean
  /** Wrap the covers into rows that fit the width, each row on its own plank. */
  rows?: boolean
  className?: string
}) {
  const shelfRef = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)

  /* Rows are packed against the measured width, so a resize repacks them. */
  useLayoutEffect(() => {
    const shelf = shelfRef.current
    if (!rows || !shelf) return

    /* Measure the content box: a consumer may pass its own padding. */
    const measure = () => {
      const styles = getComputedStyle(shelf)
      const gutters = parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight)
      const available = shelf.clientWidth - gutters
      setWidth((current) => (current === available ? current : available))
    }
    measure()

    const observer = new ResizeObserver(measure)
    observer.observe(shelf)
    return () => observer.disconnect()
  }, [rows])

  const packed = useMemo(
    () => (rows ? packRows(books, width) : [books.map((book, index) => ({ book, index }))]),
    [rows, books, width],
  )

  const cover = ({ book, index }: Placed) => (
    <BookCover
      key={book.id}
      book={book}
      coverSrc={book.coverSrc}
      style={{ height: heights[index % heights.length] }}
      className="shrink-0"
      progress={progress}
      interactive
      onClick={onOpen ? () => onOpen(book) : undefined}
    />
  )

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

      {rows ? (
        <div ref={shelfRef}>
          {packed.map((row, index) => (
            <div key={index}>
              <div className="flex items-end pt-4" style={{ gap: COVER_GAP }}>
                {row.map(cover)}
              </div>
              <ShelfBoard />
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="no-scrollbar flex items-end gap-1.5 overflow-x-auto px-0.5 pb-0 pt-2">
            {books.map((book, index) => cover({ book, index }))}
          </div>
          <ShelfBoard />
        </>
      )}
    </section>
  )
}
