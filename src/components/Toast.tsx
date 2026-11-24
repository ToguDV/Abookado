import { Check, CircleAlert, Info, X } from 'lucide-react'
import { cn } from '../lib/cn'

export type ToastTone = 'success' | 'info' | 'danger'

const toneStyles: Record<ToastTone, string> = {
  success: 'bg-jet text-tint-ink',
  info: 'bg-opal text-tint-ink',
  danger: 'bg-danger text-paper',
}

const toneIcons: Record<ToastTone, typeof Check> = {
  success: Check,
  info: Info,
  danger: CircleAlert,
}

/**
 * Presentational notification. `ToastProvider` arranges the timing, stacking
 * and portal; this component only paints one item.
 */
export function Toast({
  message = 'Added to shelf',
  tone = 'success',
  onUndo,
  onAction,
  actionLabel,
  onDismiss,
  className,
}: {
  message?: string
  tone?: ToastTone
  onUndo?: () => void
  onAction?: () => void
  actionLabel?: string
  onDismiss?: () => void
  className?: string
}) {
  const Icon = toneIcons[tone]
  const action = onAction ?? onUndo

  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn(
        'inline-flex items-center gap-2.5 rounded-full bg-ink py-1.5 pl-1.5 pr-2 text-paper shadow-lift',
        className,
      )}
    >
      <span className={cn('grid h-6 w-6 shrink-0 place-items-center rounded-full', toneStyles[tone])}>
        <Icon size={12} strokeWidth={2.4} aria-hidden />
      </span>

      <span className="min-w-0 flex-1 truncate text-body tracking-snug">{message}</span>

      {action && (
        <button
          type="button"
          onClick={action}
          className="inline-flex h-6 shrink-0 items-center rounded-full px-1 font-mono text-eyebrow uppercase tracking-widest text-paper/70 transition-colors duration-base hover:text-paper focus-visible:outline-jet"
        >
          {actionLabel ?? 'Undo'}
        </button>
      )}

      {onDismiss && (
        <button
          type="button"
          aria-label="Dismiss notification"
          onClick={onDismiss}
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-paper/60 transition-colors duration-base hover:bg-paper/10 hover:text-paper"
        >
          <X size={12} aria-hidden />
        </button>
      )}
    </div>
  )
}
