import { useId } from 'react'
import type { InputHTMLAttributes, ReactNode } from 'react'
import { cn } from '../lib/cn'

export function TextField({
  label,
  hint,
  error,
  icon,
  id,
  className,
  inputClassName,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & {
  label?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  icon?: ReactNode
  inputClassName?: string
}) {
  const autoId = useId()
  const fieldId = id ?? autoId
  const messageId = hint || error ? `${fieldId}-message` : undefined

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
      <div
        className={cn(
          'flex h-10 items-center gap-2 rounded-xl bg-paper px-3 ring-1 ring-inset transition-shadow duration-300',
          error
            ? 'ring-danger/60 focus-within:ring-danger'
            : 'ring-line focus-within:ring-axolotl/50 dark:focus-within:ring-jet/40',
        )}
      >
        {icon && (
          <span className="shrink-0 text-ink-muted" aria-hidden>
            {icon}
          </span>
        )}
        <input
          id={fieldId}
          aria-invalid={error ? true : undefined}
          aria-describedby={messageId}
          className={cn(
            'h-full min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none',
            'placeholder:text-ink-muted md:text-[13px]',
            inputClassName,
          )}
          {...rest}
        />
      </div>
      {(error || hint) && (
        <p
          id={messageId}
          className={cn('mt-1.5 text-[11px] leading-snug', error ? 'text-danger' : 'text-ink-muted')}
        >
          {error ?? hint}
        </p>
      )}
    </div>
  )
}
