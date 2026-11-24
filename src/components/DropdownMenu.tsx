import { MoreHorizontal } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import { cn } from '../lib/cn'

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
  const containerRef = useRef<HTMLDivElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuId = useId()

  useEffect(() => {
    if (!open) return

    const onPointerDown = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    }

    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus()

    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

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

  const close = (restoreFocus = true) => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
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

      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          onKeyDown={onMenuKeyDown}
          className={cn(
            'absolute top-full z-popover mt-2 min-w-[196px] animate-rise rounded-xl bg-paper p-1',
            'shadow-lift ring-1 ring-inset ring-line',
            align === 'end' ? 'right-0' : 'left-0',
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
        </div>
      )}
    </div>
  )
}
