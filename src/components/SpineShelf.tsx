import { Play } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { LibraryBook } from '../lib/books'
import { tones } from '../lib/books'
import { cn } from '../lib/cn'
import { CoverArt } from './CoverArt'

/**
 * A spine's width, the width it takes when it turns into its cover, and the gap
 * between two spines. The spines render with these values, so the row packer
 * can never measure one width and draw another.
 */
const SPINE_WIDTH = 46
const SPINE_EXPANDED = 222
const SPINE_GAP = 4

/**
 * Rows are a packing problem, not a grid: a row takes as many spines as it has
 * room for and the next one starts a new plank. The expanded spine is much
 * wider, so the packer reads the width of each book, not an average.
 */
function packRows(books: LibraryBook[], width: number, activeId?: string): LibraryBook[][] {
  if (width <= 0) return [books]

  const rows: LibraryBook[][] = []
  let row: LibraryBook[] = []
  let used = 0

  for (const book of books) {
    const bookWidth = book.id === activeId ? SPINE_EXPANDED : SPINE_WIDTH

    if (row.length > 0 && used + SPINE_GAP + bookWidth > width) {
      rows.push(row)
      row = []
      used = 0
    }

    used += (row.length > 0 ? SPINE_GAP : 0) + bookWidth
    row.push(book)
  }

  if (row.length > 0) rows.push(row)
  return rows.length > 0 ? rows : [books]
}

function Spine({
  book,
  active,
  expandable,
  onSelect,
  onOpen,
}: {
  book: LibraryBook
  active: boolean
  expandable: boolean
  onSelect: () => void
  onOpen?: () => void
}) {
  const tone = tones[book.tone]
  /** A spine that is not the open one is a button that brings it forward. */
  const forward = expandable && !active

  return (
    <button
      type="button"
      aria-pressed={expandable ? active : undefined}
      aria-label={forward ? `Bring ${book.title} forward` : `Open ${book.title}`}
      title={`${book.title} · ${book.author}`}
      onClick={forward ? onSelect : onOpen}
      className={cn(
        'group relative shrink-0 overflow-hidden rounded-[3px] text-left',
        'shadow-book ring-1 ring-black/[0.08] transition-all duration-slow ease-soft dark:ring-white/[0.08]',
        active
          ? 'h-[336px] shadow-lift ring-black/[0.12] dark:ring-white/[0.12]'
          : 'h-[300px] hover:-translate-y-2.5',
      )}
      style={{
        backgroundColor: tone.bg,
        color: tone.ink,
        width: active ? SPINE_EXPANDED : SPINE_WIDTH,
      }}
    >
      {/* spine */}
      <span
        className={cn(
          'absolute inset-0 flex flex-col items-center justify-between py-3 transition-opacity duration-base',
          active ? 'pointer-events-none opacity-0' : 'opacity-100',
        )}
      >
        {/* Long titles are the norm in a real library: clip them, never the badge. */}
        <span className="flex min-h-0 flex-1 flex-col items-center justify-between gap-2 overflow-hidden">
          <span className="spine-text whitespace-nowrap font-display text-body leading-none">
            {book.title}
          </span>
          <span className="spine-text font-mono text-eyebrow uppercase tracking-eyebrow whitespace-nowrap opacity-65">
            {book.author}
          </span>
        </span>
        <span
          className="grid h-5 w-9 shrink-0 place-items-center rounded-[2px] border font-mono text-eyebrow uppercase tracking-wide"
          style={{ borderColor: tone.soft }}
        >
          {book.format}
        </span>
      </span>

      {/* cover face of the active book */}
      <span
        className={cn(
          'absolute inset-0 transition-opacity duration-slow',
          active ? 'opacity-100' : 'opacity-0',
        )}
      >
        <CoverArt book={book} className="rounded-none" />
        <span
          aria-hidden
          className="absolute inset-y-0 right-0 w-[5px] bg-cover-edge shadow-spine-line"
        />
        <span className="absolute right-3 top-3 grid h-9 w-9 place-items-center rounded-full bg-cover-paper/95 text-tint-ink ring-1 ring-inset ring-black/[0.08] transition-colors duration-base group-hover:bg-cover-accent group-hover:text-cover-paper">
          <Play size={12} fill="currentColor" aria-hidden />
        </span>
      </span>
    </button>
  )
}

/** The plank every row stands on: a thin line, then the board with its shadow. */
function Plank() {
  return (
    <div aria-hidden>
      <div className="h-[2px] bg-line/70" />
      <div className="h-[7px] bg-plank/90 shadow-plank" />
    </div>
  )
}

export function SpineShelf({
  books,
  onOpen,
  className,
  initialId,
  rows = false,
  expand = true,
}: {
  books: LibraryBook[]
  onOpen?: (book: LibraryBook) => void
  className?: string
  initialId?: string
  /** Wrap the spines into rows that fit the width, each row on its own plank. */
  rows?: boolean
  /** Turn the chosen spine into its cover. Off when one click should open the book. */
  expand?: boolean
}) {
  const [selectedId, setSelectedId] = useState(initialId ?? books[0]?.id)
  const active = expand ? (books.find((book) => book.id === selectedId) ?? books[0]) : undefined
  const activeId = active?.id

  const shelfRef = useRef<HTMLDivElement>(null)
  const rowRef = useRef<HTMLDivElement>(null)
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

  useEffect(() => {
    if (rows) return

    const row = rowRef.current
    const target = row?.querySelector<HTMLElement>('[data-active="true"]')
    if (!row || !target) return
    const rowBox = row.getBoundingClientRect()
    const targetBox = target.getBoundingClientRect()
    const delta = targetBox.left - rowBox.left - (row.clientWidth - targetBox.width) / 2
    row.scrollTo({ left: row.scrollLeft + delta, behavior: 'smooth' })
  }, [active?.id, rows])

  const packedRows = useMemo(
    () => (rows ? packRows(books, width, activeId) : [books]),
    [rows, books, width, activeId],
  )

  const spine = (book: LibraryBook) => (
    <Spine
      book={book}
      active={book.id === activeId}
      expandable={expand}
      onSelect={() => setSelectedId(book.id)}
      onOpen={() => onOpen?.(book)}
    />
  )

  const caption = active && (
    <div className="mt-5 flex h-9 items-center justify-center gap-3">
      <span className="font-display text-title-sm tracking-snug text-ink">{active.title}</span>
      <span aria-hidden className="h-3 w-px bg-line" />
      <span className="font-mono text-eyebrow uppercase tracking-caps text-ink-muted">
        {active.author} · {active.year}
      </span>
      <button
        type="button"
        aria-label={`Read ${active.title}`}
        onClick={() => onOpen?.(active)}
        className="grid h-8 w-8 place-items-center rounded-full text-ink-muted ring-1 ring-inset ring-line transition-colors duration-base hover:text-accent hover:ring-opal"
      >
        <Play size={10} fill="currentColor" aria-hidden />
      </button>
    </div>
  )

  if (rows) {
    return (
      <div ref={shelfRef} className={cn('w-full', className)}>
        {packedRows.map((row, index) => (
          <div key={index}>
            <ul className="flex items-end pt-10" style={{ gap: SPINE_GAP }}>
              {row.map((book) => (
                <li key={book.id} className="shrink-0">
                  {spine(book)}
                </li>
              ))}
            </ul>
            <Plank />
          </div>
        ))}
        {caption}
      </div>
    )
  }

  return (
    <div className={cn('w-full', className)}>
      <div ref={rowRef} className="no-scrollbar overflow-x-auto scroll-smooth">
        <ul className="mx-auto flex w-max items-end gap-1 px-6 pt-12">
          {books.map((book) => (
            <li key={book.id} data-active={book.id === active?.id} className="shrink-0">
              {spine(book)}
            </li>
          ))}
        </ul>
      </div>

      <Plank />

      {caption}
    </div>
  )
}
