import { cn } from '../lib/cn'

type Chip = { value: string; label: string }

export function FilterChips({
  items,
  value,
  onChange,
  className,
}: {
  items: Chip[]
  value: string
  onChange: (value: string) => void
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-1.5', className)}>
      {items.map((item) => {
        const active = item.value === value
        return (
          <button
            key={item.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(item.value)}
            className={cn(
              'h-8 rounded-full px-3 font-mono text-[10px] uppercase tracking-[0.14em] transition-colors duration-300 ease-soft',
              active
                ? 'bg-accent text-on-accent'
                : 'bg-paper/70 text-ink-soft ring-1 ring-inset ring-line hover:text-ink hover:ring-opal',
            )}
          >
            {item.label}
          </button>
        )
      })}
    </div>
  )
}
