import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

type Tone = 'neutral' | 'accent' | 'warning' | 'danger'

const tones: Record<Tone, string> = {
  neutral: 'bg-shell text-ink-soft ring-line',
  accent: 'bg-jet/45 text-accent ring-axolotl/25 dark:bg-jet/[0.14] dark:ring-jet/20',
  warning:
    'bg-vanilla/40 text-[#6E5B34] ring-vanilla dark:bg-vanilla/[0.12] dark:text-[#E7D9B4] dark:ring-vanilla/25',
  danger: 'bg-danger/10 text-danger ring-danger/25 dark:bg-danger/[0.12]',
}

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
        'inline-flex shrink-0 items-center gap-1.5 rounded-full font-mono uppercase ring-1 ring-inset',
        size === 'sm' ? 'h-[18px] px-1.5 text-[8px] tracking-[0.12em]' : 'h-5 px-2 text-[9px] tracking-[0.16em]',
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
