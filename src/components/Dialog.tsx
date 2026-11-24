import { X } from 'lucide-react'
import { useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '../lib/cn'
import { useFocusTrap } from '../lib/useFocusTrap'

export function Dialog({
  open,
  title,
  description,
  onClose,
  footer,
  size = 'md',
  className,
  children,
}: {
  open: boolean
  title: ReactNode
  description?: ReactNode
  onClose: () => void
  footer?: ReactNode
  size?: 'sm' | 'md'
  className?: string
  children?: ReactNode
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  useFocusTrap(panelRef, open, onClose)

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center p-3 sm:items-center sm:p-6">
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 animate-fade bg-scrim/40 backdrop-blur-[2px] dark:bg-scrim/70"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className={cn(
          'relative w-full animate-rise rounded-[20px] bg-paper p-5 shadow-lift ring-1 ring-inset ring-line',
          size === 'sm' ? 'max-w-[352px]' : 'max-w-[440px]',
          className,
        )}
      >
        <header className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="font-display text-[19px] leading-tight tracking-[-0.015em] text-ink"
            >
              {title}
            </h2>
            {description && (
              <p id={descriptionId} className="mt-1.5 text-[12.5px] leading-relaxed text-ink-soft">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-muted transition-colors duration-300 ease-soft hover:bg-wash hover:text-ink"
          >
            <X size={14} aria-hidden />
          </button>
        </header>

        {children && <div className="mt-4">{children}</div>}

        {footer && <footer className="mt-5 flex flex-wrap items-center justify-end gap-2">{footer}</footer>}
      </div>
    </div>,
    document.body,
  )
}
