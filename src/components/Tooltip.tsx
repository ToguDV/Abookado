import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

const sides = {
  top: 'bottom-full left-1/2 mb-2 -translate-x-1/2',
  bottom: 'top-full left-1/2 mt-2 -translate-x-1/2',
  left: 'right-full top-1/2 mr-2 -translate-y-1/2',
  right: 'left-full top-1/2 ml-2 -translate-y-1/2',
} as const

export function Tooltip({
  label,
  side = 'top',
  className,
  children,
}: {
  label: ReactNode
  side?: keyof typeof sides
  className?: string
  children: ReactNode
}) {
  return (
    <span className={cn('group relative inline-flex', className)}>
      {children}
      <span
        role="tooltip"
        className={cn(
          'pointer-events-none absolute z-popover whitespace-nowrap rounded-lg bg-ink px-2 py-1',
          'text-meta leading-none text-paper opacity-0 shadow-lift',
          'transition-opacity duration-fast ease-soft group-hover:opacity-100 group-focus-within:opacity-100',
          sides[side],
        )}
      >
        {label}
      </span>
    </span>
  )
}
