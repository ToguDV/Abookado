import type { BookFormat } from '../lib/books'
import { cn } from '../lib/cn'

export function FileBadge({
  format,
  className,
  size = 'md',
}: {
  format: BookFormat
  className?: string
  size?: 'sm' | 'md'
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-[5px] font-mono uppercase ring-1 ring-inset',
        size === 'sm'
          ? 'h-5 px-1.5 text-eyebrow tracking-widest'
          : 'h-[22px] px-2 text-caption tracking-caps',
        format === 'epub'
          ? 'bg-jet/40 text-accent ring-axolotl/25 dark:bg-jet/[0.14] dark:ring-jet/20'
          : 'bg-vanilla/35 text-ink-soft ring-ink/10 dark:bg-vanilla/[0.12] dark:ring-vanilla/20',
        className,
      )}
    >
      {format}
    </span>
  )
}
