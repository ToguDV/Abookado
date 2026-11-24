import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

export function Divider({
  label,
  orientation = 'horizontal',
  className,
}: {
  label?: ReactNode
  orientation?: 'horizontal' | 'vertical'
  className?: string
}) {
  if (orientation === 'vertical') {
    return (
      <span
        role="separator"
        aria-orientation="vertical"
        className={cn('inline-block w-px self-stretch bg-line', className)}
      />
    )
  }

  if (!label) {
    return <div role="separator" className={cn('h-px w-full bg-line', className)} />
  }

  return (
    <div role="separator" aria-label={typeof label === 'string' ? label : undefined} className={cn('flex items-center gap-3', className)}>
      <span aria-hidden className="h-px flex-1 bg-line" />
      <span className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">{label}</span>
      <span aria-hidden className="h-px flex-1 bg-line" />
    </div>
  )
}
