import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-6 min-w-6 items-center justify-center rounded-[6px] bg-paper px-1.5',
        'font-mono text-[10px] leading-none text-ink-soft ring-1 ring-inset ring-line',
        'shadow-[0_1px_0_rgb(var(--line))]',
        className,
      )}
    >
      {children}
    </kbd>
  )
}
