import { ArrowRight } from 'lucide-react'
import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { LibraryBook } from '../lib/books'
import { cn } from '../lib/cn'
import { BookCover } from './BookCover'

/**
 * The stagger of the rail, in px so the row packer can turn it into a width.
 *
 * 176–212 tall, so a 2/3 jacket is 117–141 CSS px wide (ADR-0053). The shelf
 * used to pack them at 138–166, which is a 92–110 px jacket: on a screen with a
 * device pixel ratio of one the title of a cover arrives as a suggestion of
 * text. A jacket is the one picture this interface draws, and it is drawn to be
 * read.
 */
const heights = [184, 204, 176, 196, 212, 181, 191, 202]

/** Gap between two covers (`gap-3.5`), in px: the packer needs the number too. */
const COVER_GAP = 14

/**
 * A book on a shelf: the sheet's identity plus the jacket the file carries, when
 * it has one. `coverSrcSet` is the same jacket at the widths of its ladder
 * (ADR-0053); the shelf supplies the `sizes` half, because it is the thing that
 * decides how wide the jacket is painted.
 */
export type ShelfBook = LibraryBook & { coverSrc?: string; coverSrcSet?: string }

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

/** The board every row stands on. */
function Plank() {
  return (
    <div aria-hidden className="mt-0">
      <div className="h-[2px] bg-plank-top shadow-shelf-top" />
      <div className="h-[9px] bg-plank shadow-shelf" />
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
      coverSrcSet={book.coverSrcSet}
      coverSizes={`${Math.round(widthOf(index) * 10) / 10}px`}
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
              <Plank />
            </div>
          ))}
        </div>
      ) : (
        <>
          <div className="no-scrollbar flex items-end gap-3.5 overflow-x-auto px-0.5 pb-0 pt-2">
            {books.map((book, index) => cover({ book, index }))}
          </div>
          <Plank />
        </>
      )}
    </section>
  )
}
