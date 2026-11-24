import { useState } from 'react'
import { Search, X } from 'lucide-react'
import { cn } from '../lib/cn'

export function SearchField({
  placeholder = 'Search in my library',
  className,
}: {
  placeholder?: string
  className?: string
}) {
  const [value, setValue] = useState('')

  return (
    <div
      className={cn(
        'flex h-10 items-center gap-2 rounded-full bg-jet/35 pl-3.5 pr-2 dark:bg-jet/[0.12]',
        'ring-1 ring-inset ring-jet/70 transition-shadow duration-300 focus-within:ring-axolotl/45 dark:ring-jet/20 dark:focus-within:ring-jet/45',
        className,
      )}
    >
      <Search size={14} className="shrink-0 text-accent" aria-hidden />
      <input
        value={value}
        onChange={(event) => setValue(event.target.value)}
        placeholder={placeholder}
        aria-label={placeholder}
        className="h-full min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-soft md:text-[13px]"
      />
      {value && (
        <button
          type="button"
          onClick={() => setValue('')}
          aria-label="Clear search"
          className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-ink-soft hover:bg-paper/70 hover:text-ink"
        >
          <X size={12} />
        </button>
      )}
    </div>
  )
}
