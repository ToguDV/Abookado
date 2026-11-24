import { useId } from 'react'
import type { ReactNode, TextareaHTMLAttributes } from 'react'
import { cn } from '../lib/cn'

export function Textarea({
  label,
  hint,
  value,
  maxLength,
  rows = 4,
  id,
  className,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: ReactNode; hint?: ReactNode }) {
  const autoId = useId()
  const fieldId = id ?? autoId
  const messageId = hint ? `${fieldId}-hint` : undefined
  const count = String(value ?? '').length

  return (
    <div className={cn('w-full', className)}>
      {(label || maxLength) && (
        <div className="mb-1.5 flex items-baseline justify-between gap-2">
          {label && (
            <label
              htmlFor={fieldId}
              className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-muted"
            >
              {label}
            </label>
          )}
          {maxLength !== undefined && (
            <span className="font-mono text-[9px] tabular-nums text-ink-muted">
              {count}/{maxLength}
            </span>
          )}
        </div>
      )}
      <textarea
        id={fieldId}
        rows={rows}
        value={value}
        maxLength={maxLength}
        aria-describedby={messageId}
        className={cn(
          'w-full resize-none rounded-xl bg-paper px-3 py-2.5 text-[16px] leading-relaxed text-ink outline-none',
          'ring-1 ring-inset ring-line transition-shadow duration-300 focus:ring-axolotl/50',
          'placeholder:text-ink-muted dark:focus:ring-jet/40 md:text-[13px]',
        )}
        {...rest}
      />
      {hint && (
        <p id={messageId} className="mt-1.5 text-[11px] leading-snug text-ink-muted">
          {hint}
        </p>
      )}
    </div>
  )
}
