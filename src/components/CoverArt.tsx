import type { ReactElement } from 'react'
import type { LibraryBook, Motif } from '../lib/books'
import { tones } from '../lib/books'
import { cn } from '../lib/cn'

const motifs: Record<Motif, ReactElement> = {
  sun: (
    <g>
      <circle cx="50" cy="46" r="25" />
      <path d="M10 88h80M24 98h52M34 108h32" opacity="0.5" />
    </g>
  ),
  ridge: (
    <g>
      <path d="M2 96l26-30 16 18 12-14 20 26" />
      <path d="M2 116h96" opacity="0.5" />
      <circle cx="72" cy="38" r="9" opacity="0.7" />
    </g>
  ),
  arch: (
    <g>
      <path d="M27 114V62a23 23 0 0 1 46 0v52" />
      <path d="M2 122h96" opacity="0.4" />
    </g>
  ),
  lines: (
    <g opacity="0.75">
      <path d="M12 42h76M12 56h64M12 70h76M12 84h50M12 98h68M12 112h58" />
    </g>
  ),
  window: (
    <g>
      <rect x="22" y="34" width="56" height="68" rx="2" />
      <path d="M41 34v68M59 34v68M22 57h56M22 79h56" opacity="0.55" />
    </g>
  ),
  crescent: (
    <g>
      <circle cx="46" cy="60" r="27" />
      <circle cx="61" cy="54" r="27" fill="var(--cover-bg)" stroke="none" />
      <path d="M12 116h76" opacity="0.35" />
    </g>
  ),
  dot: (
    <g>
      <circle cx="50" cy="62" r="26" />
      <circle cx="50" cy="62" r="13" opacity="0.7" />
      <circle cx="50" cy="62" r="3.5" fill="currentColor" stroke="none" />
    </g>
  ),
  wave: (
    <g>
      <path d="M2 66c16-12 26-12 42 0s26 12 42 0" />
      <path d="M2 84c16-12 26-12 42 0s26 12 42 0" opacity="0.65" />
      <path d="M2 102c16-12 26-12 42 0s26 12 42 0" opacity="0.35" />
    </g>
  ),
}

export function CoverArt({
  book,
  progress,
  className,
}: {
  book: LibraryBook
  progress?: boolean
  className?: string
}) {
  const tone = tones[book.tone]

  return (
    <div
      className={cn('cover relative h-full w-full overflow-hidden', className)}
      style={{ backgroundColor: tone.bg, color: tone.ink }}
    >
      <svg
        viewBox="0 0 100 150"
        className="pointer-events-none absolute inset-x-0 top-[14%] h-[58%] w-full"
        fill="none"
        stroke="currentColor"
        strokeWidth="0.9"
        aria-hidden
        style={{ color: tone.soft }}
      >
        {motifs[book.motif]}
      </svg>

      <span className="cover-type absolute inset-0 flex flex-col justify-between p-[9%]">
        <span className="text-cover-meta font-mono uppercase opacity-70">{book.author}</span>

        <span className="flex flex-col gap-[4%]">
          <span className="text-cover-title font-display font-normal">{book.title}</span>
          <span className="flex flex-col gap-[4%]">
            <span className="h-px w-full bg-current opacity-20" />
            <span className="text-cover-meta font-mono uppercase opacity-60">{book.format}</span>
          </span>
        </span>
      </span>

      {progress && book.progress > 0 && (
        <span className="absolute inset-x-0 bottom-0 h-[3px] bg-black/15">
          <span className="block h-full bg-cover-paper/90" style={{ width: `${book.progress * 100}%` }} />
        </span>
      )}
    </div>
  )
}
