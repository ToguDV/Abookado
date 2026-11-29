import { cloneElement, isValidElement, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactElement, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '../lib/cn'
import { useControllableState } from '../lib/useControllableState'

export type PopoverPlacement =
  | 'bottom-start'
  | 'bottom'
  | 'bottom-end'
  | 'top-start'
  | 'top'
  | 'top-end'

const focusableSelector =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * Anchored surface for anything that is not a menu: settings, filters, colour
 * pickers. Renders through a portal, flips when it runs out of room, closes on
 * Escape or an outside click and returns focus to the trigger.
 */
export function Popover({
  trigger,
  children,
  label,
  placement = 'bottom-start',
  open: openProp,
  onOpenChange,
  modal = false,
  className,
  panelClassName,
}: {
  trigger: ReactNode
  children: (close: () => void) => ReactNode
  label: string
  placement?: PopoverPlacement
  open?: boolean
  onOpenChange?: (open: boolean) => void
  modal?: boolean
  className?: string
  panelClassName?: string
}) {
  const [open, setOpen] = useControllableState({ value: openProp, defaultValue: false, onChange: onOpenChange })
  const triggerRef = useRef<HTMLSpanElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelId = useId()
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const focusedRef = useRef(false)

  const focusTrigger = useCallback(() => {
    triggerRef.current?.querySelector<HTMLElement>(focusableSelector)?.focus()
  }, [])

  const close = useCallback(
    (restoreFocus = true) => {
      setOpen(false)
      if (restoreFocus) focusTrigger()
    },
    [focusTrigger, setOpen],
  )

  /* measure after mount and keep the panel glued to the trigger */
  useLayoutEffect(() => {
    if (!open) {
      setPosition(null)
      return
    }

    const update = () => {
      const triggerElement = triggerRef.current
      const panel = panelRef.current
      if (!triggerElement || !panel) return

      const anchor = triggerElement.getBoundingClientRect()
      const bounds = panel.getBoundingClientRect()
      const gap = 8
      const [side, align] = placement.split('-') as ['bottom' | 'top', 'start' | 'end' | undefined]

      let top = side === 'bottom' ? anchor.bottom + gap : anchor.top - bounds.height - gap
      /* flip to the other side when there is no room */
      if (side === 'bottom' && top + bounds.height > window.innerHeight - gap) {
        top = anchor.top - bounds.height - gap
      } else if (side === 'top' && top < gap) {
        top = anchor.bottom + gap
      }

      let left =
        align === 'end'
          ? anchor.right - bounds.width
          : align === 'start'
            ? anchor.left
            : anchor.left + anchor.width / 2 - bounds.width / 2

      /* keep it on screen */
      left = Math.min(Math.max(gap, left), window.innerWidth - bounds.width - gap)
      top = Math.min(Math.max(gap, top), window.innerHeight - bounds.height - gap)

      setPosition({ top, left })
    }

    update()
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [open, placement])

  /* focus once the panel is visible (a hidden panel cannot take focus) */
  useEffect(() => {
    if (!open) {
      focusedRef.current = false
      return
    }
    if (focusedRef.current || !position) return
    const panel = panelRef.current
    const focusTarget = panel?.querySelector<HTMLElement>('[data-autofocus]') ?? panel
    focusTarget?.focus()
    focusedRef.current = true
  }, [open, position])

  /* Escape, outside click and (optionally) focus trap */
  useEffect(() => {
    if (!open) return

    const panel = panelRef.current

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        close()
        return
      }
      if (!panel || event.key !== 'Tab') return
      const items = Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector)).filter(
        (element) => element.offsetParent !== null,
      )
      if (items.length === 0) return
      const firstItem = items[0]
      const lastItem = items[items.length - 1]
      if (event.shiftKey && document.activeElement === firstItem) {
        event.preventDefault()
        lastItem.focus()
      } else if (!event.shiftKey && document.activeElement === lastItem) {
        event.preventDefault()
        firstItem.focus()
      }
    }

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }

    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onPointerDown)
    }
  }, [open, modal, close, setOpen])

  const triggerNode = isValidElement(trigger)
    ? cloneElement(trigger as ReactElement<Record<string, unknown>>, {
        'aria-haspopup': 'dialog',
        'aria-expanded': open,
        'aria-controls': open ? panelId : undefined,
      })
    : trigger

  return (
    <span
      ref={triggerRef}
      className={cn('inline-flex', className)}
      /* the panel is a portal child in the React tree: a click inside it must not toggle */
      onClick={(event) => {
        if (!triggerRef.current?.contains(event.target as Node)) return
        setOpen(!open)
      }}
    >
      {triggerNode}

      {open &&
        createPortal(
          <>
            {modal && (
              <div
                aria-hidden="true"
                onClick={() => close(false)}
                className="fixed inset-0 z-popover bg-scrim/20 dark:bg-scrim/40"
              />
            )}
            <div
              ref={panelRef}
              id={panelId}
              role="dialog"
              aria-label={label}
              aria-modal={modal || undefined}
              tabIndex={-1}
              style={position ? { top: position.top, left: position.left } : { top: 0, left: 0, visibility: 'hidden' }}
              className={cn(
                'fixed z-popover w-72 max-w-popover animate-rise rounded-xl bg-paper p-3 shadow-lift',
                'outline-none ring-1 ring-inset ring-line',
                panelClassName,
              )}
            >
              {children(() => close())}
            </div>
          </>,
          document.body,
        )}
    </span>
  )
}
