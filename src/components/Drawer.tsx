import { X } from 'lucide-react'
import { useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '../lib/cn'
import { useFocusTrap } from '../lib/useFocusTrap'

/**
 * Edge panel for mobile navigation and secondary surfaces. Focus trap, `Esc`
 * and scroll lock come from `useFocusTrap`; slides in from the chosen side.
 */
export function Drawer({
  open,
  title,
  description,
  onClose,
  side = 'start',
  footer,
  className,
  children,
}: {
  open: boolean
  title: ReactNode
  description?: ReactNode
  onClose: () => void
  side?: 'start' | 'end'
  footer?: ReactNode
  className?: string
  children: ReactNode
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const descriptionId = useId()
  useFocusTrap(panelRef, open, onClose)

  if (!open) return null

  return createPortal(
    <div className="fixed inset-0 z-overlay">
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
          'absolute inset-y-0 flex w-full max-w-drawer flex-col bg-paper shadow-lift',
          side === 'start' ? 'left-0 animate-slide-start' : 'right-0 animate-slide-end',
          className,
        )}
      >
        <header className="flex items-start justify-between gap-3 border-b border-line px-4 py-3">
          <div className="min-w-0">
            <h2 id={titleId} className="font-display text-title leading-tight tracking-snug text-ink">
              {title}
            </h2>
            {description && (
              <p id={descriptionId} className="mt-0.5 text-meta leading-body text-ink-muted">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close panel"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-muted transition-colors duration-base ease-soft hover:bg-wash hover:text-ink"
          >
            <X size={14} aria-hidden />
          </button>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto p-3">{children}</div>

        {footer && <footer className="border-t border-line px-4 py-3">{footer}</footer>}
      </div>
    </div>,
    document.body,
  )
}
