import { ChevronDown } from 'lucide-react'
import { useId } from 'react'
import type { ReactNode, SelectHTMLAttributes } from 'react'
import { cn } from '../lib/cn'

export function Select({
  label,
  options,
  id,
  className,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & {
  label?: ReactNode
  options: { value: string; label: string; disabled?: boolean }[]
}) {
  const autoId = useId()
  const fieldId = id ?? autoId

  return (
    <div className={cn('w-full', className)}>
      {label && (
        <label
          htmlFor={fieldId}
          className="mb-1.5 block font-mono text-[9px] uppercase tracking-[0.18em] text-ink-muted"
        >
          {label}
        </label>
      )}
      <div className="relative">
        <select
          id={fieldId}
          className={cn(
            'h-10 w-full appearance-none rounded-xl bg-paper pl-3 pr-9 text-[16px] text-ink outline-none md:text-[13px]',
            'ring-1 ring-inset ring-line transition-shadow duration-300 focus:ring-axolotl/50 dark:focus:ring-jet/40',
          )}
          {...rest}
        >
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown
          size={14}
          aria-hidden
          className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-ink-muted"
        />
      </div>
    </div>
  )
}
