import { BookOpen, Plus } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '../lib/cn'
import { Button } from './Button'

/**
 * Empty (or error) placeholder. The shelf copy stays the default; every other
 * state passes `icon` / `title` / `description` / `action`, or hides the upload
 * button with `showUpload={false}`.
 */
export function EmptyState({
  icon,
  title = 'Your shelf is empty',
  description,
  action,
  onUpload,
  showUpload = true,
  compact = false,
  className,
}: {
  icon?: ReactNode
  title?: ReactNode
  description?: ReactNode
  action?: ReactNode
  onUpload?: () => void
  showUpload?: boolean
  compact?: boolean
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center gap-4 text-center', compact && 'gap-2.5', className)}>
      {icon !== null && (
        <span
          className={cn(
            'grid place-items-center rounded-full border border-dashed border-morning/80 text-morning',
            compact ? 'h-10 w-10' : 'h-14 w-14',
          )}
        >
          {icon ?? <BookOpen size={compact ? 16 : 20} strokeWidth={1.5} aria-hidden />}
        </span>
      )}

      <div className={cn(compact ? 'space-y-0.5' : 'space-y-1.5')}>
        <h3
          className={cn(
            'font-display tracking-snug text-ink',
            compact ? 'text-title' : 'text-subtitle',
          )}
        >
          {title}
        </h3>
        {description && <p className="text-meta leading-body text-ink-muted">{description}</p>}
      </div>

      {action ??
        (showUpload ? (
          <Button icon={<Plus size={14} aria-hidden />} onClick={onUpload}>
            Upload a book
          </Button>
        ) : null)}
    </div>
  )
}
