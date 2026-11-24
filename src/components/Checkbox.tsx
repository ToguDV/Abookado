import { Check } from 'lucide-react'
import { useId } from 'react'
import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

export function Checkbox({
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
  const labelId = `${fieldId}-label`
  const descriptionId = description ? `${fieldId}-description` : undefined

  return (
    <label
      htmlFor={fieldId}
      className={cn(
        'flex items-start gap-2.5',
        disabled ? 'cursor-not-allowed opacity-45' : 'cursor-pointer',
        className,
      )}
    >
      <input
        id={fieldId}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-labelledby={label ? labelId : undefined}
        aria-describedby={descriptionId}
        onChange={(event) => onChange?.(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className={cn(
          'mt-px grid h-[18px] w-[18px] shrink-0 place-items-center rounded-[5px]',
          'bg-paper text-on-accent ring-1 ring-inset ring-opal transition-colors duration-300 ease-soft',
          'peer-checked:bg-accent peer-checked:ring-accent',
          'peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2',
          'peer-focus-visible:outline-[color:var(--focus)] peer-checked:[&>svg]:opacity-100',
        )}
      >
        <Check size={11} strokeWidth={3} className="opacity-0 transition-opacity duration-200" />
      </span>
      {(label || description) && (
        <span className="min-w-0">
          {label && (
            <span id={labelId} className="block text-[12.5px] leading-snug text-ink">
              {label}
            </span>
          )}
          {description && (
            <span id={descriptionId} className="mt-0.5 block text-[11px] leading-snug text-ink-muted">
              {description}
            </span>
          )}
        </span>
      )}
    </label>
  )
}
