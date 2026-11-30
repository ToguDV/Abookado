import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

type Tone = 'neutral' | 'accent' | 'warning' | 'danger'

const tones: Record<Tone, string> = {
  neutral: 'bg-shell text-ink-soft ring-line',
  accent: 'bg-jet/45 text-accent ring-axolotl/25 dark:bg-jet/[0.14] dark:ring-jet/20',
  warning:
    'bg-vanilla/40 text-vanilla-ink ring-vanilla dark:bg-vanilla/[0.12] dark:text-vanilla-ink-dark dark:ring-vanilla/25',
  danger: 'bg-danger/10 text-danger ring-danger/25 dark:bg-danger/[0.12]',
}

/**
 * A badge is one line, always: its height is fixed, so a label that wraps would
 * paint outside its own pill. A long label is the caller's cue to shorten the
 * text or move it to a wider surface, not to grow the badge.
 */
export function Badge({
  tone = 'neutral',
  size = 'md',
  dot,
  icon,
  className,
  children,
}: {
  tone?: Tone
  size?: 'sm' | 'md'
  dot?: boolean
  icon?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full font-mono uppercase ring-1 ring-inset',
        size === 'sm'
          ? 'h-5 px-1.5 text-eyebrow tracking-widest'
          : 'h-[22px] px-2 text-caption tracking-caps',
        tones[tone],
        className,
      )}
    >
      {dot && <span aria-hidden className="h-1 w-1 rounded-full bg-current" />}
      {icon}
      {children}
    </span>
  )
}
