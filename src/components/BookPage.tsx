import type { LibraryBook } from '../lib/books'
import { cn } from '../lib/cn'

const lineWidths = (seed: number) =>
  Array.from({ length: 16 }, (_, index) => 54 + ((index * 29 + seed * 13) % 44))

const numerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII']

export function BookPage({
  book,
  number,
  className,
}: {
  book: LibraryBook
  number: number
  className?: string
}) {
  const [first, second] = [lineWidths(number), lineWidths(number + 7)]

  return (
    <div
      className={cn(
        'page flex aspect-[1/1.414] h-full flex-col overflow-hidden bg-page px-[9%] py-[7%]',
        'shadow-[0_1px_2px_rgba(43,49,39,0.06)] ring-1 ring-black/[0.04] dark:shadow-[0_2px_10px_rgba(0,0,0,0.35)] dark:ring-white/[0.08]',
        className,
      )}
    >
      <div className="mb-[10%] flex items-center justify-between font-mono text-[7px] uppercase tracking-[0.18em] text-ink-muted">
        <span>{book.author}</span>
        <span>{book.format}</span>
      </div>

      {number === 1 ? (
        <h4 className="page-title mb-[9%] font-display leading-[1.05] tracking-[-0.02em] text-ink">{book.title}</h4>
      ) : (
        <h4 className="mb-[9%] font-display text-[clamp(13px,4.4cqw,22px)] leading-none text-ink-muted">
          {numerals[(number - 1) % numerals.length]}
        </h4>
      )}

      <div className="flex flex-col gap-[3cqw]">
        {first.slice(0, 16).map((width, index) => (
          <span
            key={index}
            className="h-[1cqw] min-h-[2px] rounded-full bg-ink/[0.09]"
            style={{ width: `${width}%` }}
          />
        ))}
      </div>

      <div className="mt-[5%] flex flex-col gap-[3cqw]">
        {second.slice(0, 12).map((width, index) => (
          <span
            key={index}
            className="h-[1cqw] min-h-[2px] rounded-full bg-ink/[0.09]"
            style={{ width: `${index === 11 ? Math.min(width, 52) : width}%` }}
          />
        ))}
      </div>

      <div className="mt-auto flex items-center justify-between">
        <span className="h-px w-[16%] bg-ink/[0.08]" />
        <span className="font-mono text-[7px] tabular-nums text-ink-muted">{number}</span>
      </div>
    </div>
  )
}
