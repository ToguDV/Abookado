import { LoaderCircle } from 'lucide-react'
import { cn } from '../lib/cn'

/**
 * Indeterminate loading, for work with no known shape (importing, parsing).
 * `label` is required: the visible part is a spinner, so screen readers read
 * the status.
 */
export function Spinner({
  size = 'md',
  label,
  className,
}: {
  size?: 'sm' | 'md'
  label: string
  className?: string
}) {
  return (
    <span role="status" className={cn('inline-flex items-center gap-2 text-ink-muted', className)}>
      <LoaderCircle
        size={size === 'sm' ? 14 : 18}
        strokeWidth={1.8}
        aria-hidden
        className="animate-spin"
      />
      <span className="sr-only">{label}</span>
    </span>
  )
}
