import { CircleAlert, Info, TriangleAlert, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

type Tone = 'info' | 'warning' | 'danger'

const tones: Record<Tone, { box: string; icon: string; Icon: typeof Info }> = {
  info: {
    box: 'bg-jet/35 ring-axolotl/25 dark:bg-jet/[0.12] dark:ring-jet/20',
    icon: 'text-accent',
    Icon: Info,
  },
  warning: {
    box: 'bg-vanilla/35 ring-vanilla dark:bg-vanilla/[0.1] dark:ring-vanilla/25',
    icon: 'text-vanilla-ink dark:text-vanilla-ink-dark',
    Icon: TriangleAlert,
  },
  danger: {
    box: 'bg-danger/10 ring-danger/25 dark:bg-danger/[0.12]',
    icon: 'text-danger',
    Icon: CircleAlert,
  },
}

export function Alert({
  tone = 'info',
  title,
  action,
  onDismiss,
  className,
  children,
}: {
  tone?: Tone
  title?: ReactNode
  action?: ReactNode
  onDismiss?: () => void
  className?: string
  children?: ReactNode
}) {
  const { box, icon, Icon } = tones[tone]

  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className={cn('flex items-start gap-3 rounded-xl p-3.5 ring-1 ring-inset', box, className)}
    >
      <span className={cn('grid h-7 w-7 shrink-0 place-items-center rounded-full bg-paper/70', icon)} aria-hidden>
        <Icon size={14} strokeWidth={1.8} />
      </span>
      <div className="min-w-0 flex-1">
        {title && <p className="text-body font-medium leading-snug text-ink">{title}</p>}
        {children && <div className="mt-0.5 text-body leading-relaxed text-ink-soft">{children}</div>}
        {action && <div className="mt-2.5 flex flex-wrap items-center gap-2">{action}</div>}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss message"
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-ink-muted transition-colors duration-base hover:bg-paper hover:text-ink"
        >
          <X size={12} aria-hidden />
        </button>
      )}
    </div>
  )
}
