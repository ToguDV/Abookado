import { useId } from 'react'
import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

export function Switch({
  label,
  description,
  checked,
  onChange,
  disabled,
  id,
  className,
}: {
  label?: ReactNode
  description?: ReactNode
  checked: boolean
  onChange?: (checked: boolean) => void
  disabled?: boolean
  id?: string
  className?: string
}) {
  const autoId = useId()
  const fieldId = id ?? autoId
  const descriptionId = description ? `${fieldId}-description` : undefined

  return (
    <label
      htmlFor={fieldId}
      className={cn(
        'flex items-center justify-between gap-4',
        disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer',
        className,
      )}
    >
      {(label || description) && (
        <span className="min-w-0">
          {label && <span className="block text-[12.5px] leading-snug text-ink">{label}</span>}
          {description && (
            <span id={descriptionId} className="mt-0.5 block text-[11px] leading-snug text-ink-muted">
              {description}
            </span>
          )}
        </span>
      )}
      <input
        id={fieldId}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-describedby={descriptionId}
        onChange={(event) => onChange?.(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5',
          'bg-opal/70 transition-colors duration-300 ease-soft dark:bg-line/80',
          'peer-checked:bg-accent peer-focus-visible:outline peer-focus-visible:outline-2',
          'peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[color:var(--focus)]',
        )}
      >
        <span
          className={cn(
            'h-5 w-5 rounded-full bg-paper shadow-[0_1px_2px_rgba(20,26,20,0.35)] transition-transform duration-300 ease-soft',
            checked && 'translate-x-5',
          )}
        />
      </span>
    </label>
  )
}
