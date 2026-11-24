import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

type Tab<T extends string> = { value: T; label: string; icon?: ReactNode }

export function SegmentedTabs<T extends string>({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: Tab<T>[]
  value: T
  onChange: (value: T) => void
  className?: string
}) {
  return (
    <div
      role="tablist"
      className={cn('inline-flex items-center gap-1 rounded-full bg-shell p-1 ring-1 ring-inset ring-line/80', className)}
    >
      {tabs.map((tab) => {
        const active = tab.value === value
        return (
          <button
            key={tab.value}
            type="button"
            role="tab"
            aria-selected={active}
            onClick={() => onChange(tab.value)}
            className={cn(
              'inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[12px] transition-colors duration-300 ease-soft',
              active
                ? 'bg-paper text-ink shadow-[0_1px_2px_rgba(43,49,39,0.08)]'
                : 'text-ink-soft hover:text-ink',
            )}
          >
            {tab.icon}
            {tab.label}
          </button>
        )
      })}
    </div>
  )
}
