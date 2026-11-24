import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

export function Card({
  eyebrow,
  title,
  actions,
  footer,
  children,
  className,
}: {
  eyebrow?: ReactNode
  title?: ReactNode
  actions?: ReactNode
  footer?: ReactNode
  children?: ReactNode
  className?: string
}) {
  const hasHeader = Boolean(eyebrow || title || actions)

  return (
    <div
      className={cn(
        'flex w-full flex-col overflow-hidden rounded-2xl bg-paper ring-1 ring-inset ring-line/80 shadow-soft',
        className,
      )}
    >
      {hasHeader && (
        <header className="flex items-start justify-between gap-3 border-b border-line/70 px-4 py-3.5">
          <div className="min-w-0">
            {eyebrow && (
              <p className="mb-1 font-mono text-[9px] uppercase tracking-[0.18em] text-ink-muted">{eyebrow}</p>
            )}
            {title && <h3 className="font-display text-[17px] leading-tight tracking-[-0.01em] text-ink">{title}</h3>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-1.5">{actions}</div>}
        </header>
      )}
      {children && <div className="px-4 py-3.5 text-[13px] leading-relaxed text-ink-soft">{children}</div>}
      {footer && (
        <footer className="mt-auto flex items-center justify-between gap-3 border-t border-line/70 px-4 py-2.5">
          {footer}
        </footer>
      )}
    </div>
  )
}
