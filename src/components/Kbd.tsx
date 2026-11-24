import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

export function Kbd({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-6 min-w-6 items-center justify-center rounded-[6px] bg-paper px-1.5',
        'font-mono text-caption leading-none text-ink-soft ring-1 ring-inset ring-line',
        'shadow-key',
        className,
      )}
    >
      {children}
    </kbd>
  )
}
