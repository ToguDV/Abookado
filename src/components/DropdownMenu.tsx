import { MoreHorizontal } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '../lib/cn'
import { useFocusTrap } from '../lib/useFocusTrap'

export type MenuEntry =
  | {
      value: string
      label: string
      icon?: ReactNode
      danger?: boolean
      disabled?: boolean
      onSelect?: () => void
    }
  | { separator: true }

export function DropdownMenu({
  label,
  trigger,
  items,
  align = 'end',
  className,
}: {
  label: string
  trigger?: ReactNode
  items: MenuEntry[]
  align?: 'start' | 'end'
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null)
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuId = useId()

  const close = (restoreFocus = true) => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }

  /* Escape, Tab containment and focus restoration are the sheet's standard trap */
  useFocusTrap(menuRef, open, () => close())

  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node
      if (containerRef.current?.contains(target) || menuRef.current?.contains(target)) return
      setOpen(false)
    }

    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open])

  /* measure after mount and keep the portalled panel glued to the trigger */
  useLayoutEffect(() => {
    if (!open) {
      setPosition(null)
      return
    }

    const update = () => {
      const triggerElement = triggerRef.current
      const panel = menuRef.current
      if (!triggerElement || !panel) return

      const anchor = triggerElement.getBoundingClientRect()
      const bounds = panel.getBoundingClientRect()
      const gap = 8

      let top = anchor.bottom + gap
      /* flip above the trigger when there is no room below */
      if (top + bounds.height > window.innerHeight - gap) {
        top = anchor.top - bounds.height - gap
      }

      let left = align === 'end' ? anchor.right - bounds.width : anchor.left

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
  }, [open, align])

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const nodes = Array.from(
      menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [],
    )
    if (nodes.length === 0) return
    const index = nodes.indexOf(document.activeElement as HTMLElement)
    const next =
      event.key === 'Home'
        ? 0
        : event.key === 'End'
          ? nodes.length - 1
          : event.key === 'ArrowUp'
            ? (index - 1 + nodes.length) % nodes.length
            : (index + 1) % nodes.length
    nodes[next]?.focus()
  }

  return (
    <div ref={containerRef} className={cn('relative inline-flex', className)}>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key !== 'ArrowDown') return
          event.preventDefault()
          setOpen(true)
        }}
        className={cn(
          'grid h-9 w-9 place-items-center rounded-full bg-paper text-ink-soft ring-1 ring-inset ring-line',
          'transition-colors duration-base ease-soft hover:text-accent hover:ring-opal',
          open && 'text-accent ring-opal',
        )}
      >
        {trigger ?? <MoreHorizontal size={15} aria-hidden />}
      </button>

      {open &&
        createPortal(
          <div
            ref={menuRef}
            id={menuId}
            role="menu"
            aria-label={label}
            onKeyDown={onMenuKeyDown}
            style={position ? { top: position.top, left: position.left } : { top: 0, left: 0 }}
            className={cn(
              'fixed z-popover min-w-[196px] animate-rise rounded-xl bg-paper p-1',
              'shadow-lift ring-1 ring-inset ring-line',
            )}
          >
            {items.map((item, index) =>
              'separator' in item ? (
                <div key={`separator-${index}`} role="separator" className="my-1 h-px bg-line" />
              ) : (
                <button
                  key={item.value}
                  type="button"
                  role="menuitem"
                  disabled={item.disabled}
                  onClick={() => {
                    item.onSelect?.()
                    close()
                  }}
                  className={cn(
                    'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-body',
                    'transition-colors duration-fast',
                    item.danger ? 'text-danger hover:bg-danger/10' : 'text-ink hover:bg-wash',
                    item.disabled && 'pointer-events-none opacity-40',
                  )}
                >
                  {item.icon && (
                    <span className={cn('shrink-0', item.danger ? 'text-danger' : 'text-ink-muted')} aria-hidden>
                      {item.icon}
                    </span>
                  )}
                  <span className="flex-1">{item.label}</span>
                </button>
              ),
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}
