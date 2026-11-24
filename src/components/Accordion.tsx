import { ChevronDown } from 'lucide-react'
import { useId } from 'react'
import type { ReactNode } from 'react'
import { cn } from '../lib/cn'
import { useControllableState } from '../lib/useControllableState'

/**
 * Single disclosure: a trigger row plus a panel animated with
 * `grid-template-rows` (no height measuring in JS).
 */
export function Collapsible({
  trigger,
  children,
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  disabled,
  className,
  triggerClassName,
  panelClassName,
}: {
  trigger: ReactNode
  children: ReactNode
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean) => void
  disabled?: boolean
  className?: string
  triggerClassName?: string
  panelClassName?: string
}) {
  const [open, setOpen] = useControllableState({ value: openProp, defaultValue: defaultOpen, onChange: onOpenChange })
  const triggerId = useId()
  const panelId = useId()

  return (
    <div className={cn('w-full', className)}>
      <button
        id={triggerId}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
        className={cn(
          'flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left text-body text-ink',
          'transition-colors duration-base ease-soft hover:bg-wash disabled:pointer-events-none disabled:opacity-40',
          triggerClassName,
        )}
      >
        <span className="min-w-0 flex-1">{trigger}</span>
        <ChevronDown
          size={14}
          aria-hidden
          className={cn(
            'shrink-0 text-ink-muted transition-transform duration-base ease-soft',
            open && 'rotate-180',
          )}
        />
      </button>

      <div id={panelId} role="region" aria-labelledby={triggerId} className="collapse-grid" data-open={open}>
        <div className="min-h-0 overflow-hidden">
          <div className={cn('px-3 pb-3 pt-1 text-meta leading-body text-ink-soft', panelClassName)}>{children}</div>
        </div>
      </div>
    </div>
  )
}

export type AccordionItem = {
  id: string
  title: ReactNode
  subtitle?: ReactNode
  icon?: ReactNode
  content: ReactNode
  disabled?: boolean
}

/**
 * Group of `Collapsible` rows. `single` keeps one open (and can forbid closing
 * the active one); `multiple` allows any combination.
 */
export function Accordion({
  items,
  type = 'single',
  value,
  defaultValue = [],
  onValueChange,
  collapsible = true,
  className,
  itemClassName,
}: {
  items: AccordionItem[]
  type?: 'single' | 'multiple'
  value?: string[]
  defaultValue?: string[]
  onValueChange?: (value: string[]) => void
  collapsible?: boolean
  className?: string
  itemClassName?: string
}) {
  const [openIds, setOpenIds] = useControllableState({
    value,
    defaultValue,
    onChange: onValueChange,
  })

  return (
    <div className={cn('w-full', className)}>
      {items.map((item, index) => {
        const open = openIds.includes(item.id)
        return (
          <div
            key={item.id}
            className={cn(
              index > 0 && 'border-t border-line/70',
              itemClassName,
            )}
          >
            <Collapsible
              open={open}
              disabled={item.disabled}
              trigger={
                <span className="flex items-center gap-2.5">
                  {item.icon && <span className="shrink-0 text-ink-muted">{item.icon}</span>}
                  <span className="min-w-0">
                    <span className="block text-body text-ink">{item.title}</span>
                    {item.subtitle && (
                      <span className="mt-0.5 block font-mono text-eyebrow uppercase tracking-widest text-ink-muted">
                        {item.subtitle}
                      </span>
                    )}
                  </span>
                </span>
              }
              onOpenChange={(next) => {
                if (!next && !collapsible && type === 'single') return
                if (type === 'single') {
                  setOpenIds(next ? [item.id] : [])
                  return
                }
                setOpenIds(next ? [...openIds, item.id] : openIds.filter((id) => id !== item.id))
              }}
            >
              {item.content}
            </Collapsible>
          </div>
        )
      })}
    </div>
  )
}
