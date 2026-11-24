import { Play } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { LibraryBook } from '../lib/books'
import { tones } from '../lib/books'
import { cn } from '../lib/cn'
import { CoverArt } from './CoverArt'

function Spine({
  book,
  active,
  onSelect,
  onOpen,
}: {
  book: LibraryBook
  active: boolean
  onSelect: () => void
  onOpen?: () => void
}) {
  const tone = tones[book.tone]

  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={active ? `Read ${book.title}` : `Bring ${book.title} forward`}
      onClick={active ? onOpen : onSelect}
      className={cn(
        'group relative shrink-0 overflow-hidden rounded-[3px] text-left',
        'shadow-book ring-1 ring-black/[0.08] transition-all duration-slow ease-soft dark:ring-white/[0.08]',
        active
          ? 'h-[336px] w-[222px] shadow-lift ring-black/[0.12] dark:ring-white/[0.12]'
          : 'h-[300px] w-[46px] hover:-translate-y-2.5',
      )}
      style={{ backgroundColor: tone.bg, color: tone.ink }}
    >
      {/* spine */}
      <span
        className={cn(
          'absolute inset-0 flex flex-col items-center justify-between py-3 transition-opacity duration-base',
          active ? 'pointer-events-none opacity-0' : 'opacity-100',
        )}
      >
        <span className="spine-text whitespace-nowrap font-display text-body leading-none">
          {book.title}
        </span>
        <span className="spine-text font-mono text-eyebrow uppercase tracking-eyebrow whitespace-nowrap opacity-65">
          {book.author}
        </span>
        <span
          className="grid h-5 w-9 place-items-center rounded-[2px] border font-mono text-eyebrow uppercase tracking-wide"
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

export function SpineShelf({
  books,
  onOpen,
  className,
  initialId,
}: {
  books: LibraryBook[]
  onOpen?: (book: LibraryBook) => void
  className?: string
  initialId?: string
}) {
  const [activeId, setActiveId] = useState(initialId ?? books[0]?.id)
  const active = books.find((book) => book.id === activeId) ?? books[0]
  const rowRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const row = rowRef.current
    const target = row?.querySelector<HTMLElement>('[data-active="true"]')
    if (!row || !target) return
    const rowBox = row.getBoundingClientRect()
    const targetBox = target.getBoundingClientRect()
    const delta = targetBox.left - rowBox.left - (row.clientWidth - targetBox.width) / 2
    row.scrollTo({ left: row.scrollLeft + delta, behavior: 'smooth' })
  }, [active?.id])

  return (
    <div className={cn('w-full', className)}>
      <div ref={rowRef} className="no-scrollbar overflow-x-auto scroll-smooth">
        <div className="mx-auto flex w-max items-end gap-1 px-6 pt-12">
          {books.map((book) => (
            <div key={book.id} data-active={book.id === active?.id} className="shrink-0">
              <Spine
                book={book}
                active={book.id === active?.id}
                onSelect={() => setActiveId(book.id)}
                onOpen={() => onOpen?.(book)}
              />
            </div>
          ))}
        </div>
      </div>

      <div aria-hidden>
        <div className="h-[2px] bg-line/70" />
        <div className="h-[7px] bg-plank/90 shadow-plank" />
      </div>

      <div className="mt-5 flex h-9 items-center justify-center gap-3">
        <span className="font-display text-title-sm tracking-snug text-ink">{active?.title}</span>
        <span aria-hidden className="h-3 w-px bg-line" />
        <span className="font-mono text-eyebrow uppercase tracking-caps text-ink-muted">
          {active?.author} · {active?.year}
        </span>
        <button
          type="button"
          aria-label={`Read ${active?.title}`}
          onClick={() => active && onOpen?.(active)}
          className="grid h-8 w-8 place-items-center rounded-full text-ink-muted ring-1 ring-inset ring-line transition-colors duration-base hover:text-accent hover:ring-opal"
        >
          <Play size={10} fill="currentColor" aria-hidden />
        </button>
      </div>
    </div>
  )
}
