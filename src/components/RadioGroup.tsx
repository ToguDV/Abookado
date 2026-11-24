import { useId } from 'react'
import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

type Option<T extends string> = {
  value: T
  label: ReactNode
  description?: ReactNode
  disabled?: boolean
}

export function RadioGroup<T extends string>({
  label,
  options,
  value,
  onChange,
  name,
  className,
}: {
  label?: ReactNode
  options: Option<T>[]
  value: T
  onChange?: (value: T) => void
  name?: string
  className?: string
}) {
  const autoName = useId()
  const groupName = name ?? autoName

  return (
    <fieldset className={cn('w-full', className)}>
      {label && (
        <legend className="mb-2 font-mono text-[9px] uppercase tracking-[0.18em] text-ink-muted">{label}</legend>
      )}
      <div className="space-y-2.5">
        {options.map((option) => {
          const checked = option.value === value
          return (
            <label
              key={option.value}
              className={cn('flex items-start gap-2.5', option.disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer')}
            >
              <input
                type="radio"
                name={groupName}
                value={option.value}
                checked={checked}
                disabled={option.disabled}
                onChange={() => onChange?.(option.value)}
                className="peer sr-only"
              />
              <span
                aria-hidden
                className={cn(
                  'mt-px grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full bg-paper',
                  'ring-1 ring-inset transition-colors duration-300 ease-soft',
                  checked ? 'ring-accent' : 'ring-opal',
                  'peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2',
                  'peer-focus-visible:outline-[color:var(--focus)]',
                )}
              >
                <span
                  className={cn(
                    'h-2 w-2 rounded-full bg-accent transition-transform duration-200 ease-soft',
                    checked ? 'scale-100' : 'scale-0',
                  )}
                />
              </span>
              <span className="min-w-0">
                <span className="block text-[12.5px] leading-snug text-ink">{option.label}</span>
                {option.description && (
                  <span className="mt-0.5 block text-[11px] leading-snug text-ink-muted">
                    {option.description}
                  </span>
                )}
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
