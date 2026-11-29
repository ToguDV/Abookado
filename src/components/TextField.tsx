import { useId } from 'react'
import type { InputHTMLAttributes, ReactNode } from 'react'
import { cn } from '../lib/cn'

export function TextField({
  label,
  hint,
  error,
  icon,
  trailing,
  id,
  className,
  inputClassName,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & {
  label?: ReactNode
  hint?: ReactNode
  error?: ReactNode
  icon?: ReactNode
  /** Action at the end of the field, e.g. a password reveal toggle. */
  trailing?: ReactNode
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
          className="mb-1.5 block font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted"
        >
          {label}
        </label>
      )}
      <div
        className={cn(
          'flex h-10 items-center gap-2 rounded-xl bg-paper px-3 ring-1 ring-inset transition-shadow duration-base',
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
            'h-full min-w-0 flex-1 bg-transparent text-lead text-ink outline-none',
            'placeholder:text-ink-muted md:text-body',
            inputClassName,
          )}
          {...rest}
        />
        {trailing && <span className="flex shrink-0 items-center">{trailing}</span>}
      </div>
      {(error || hint) && (
        <p
          id={messageId}
          className={cn('mt-1.5 text-meta leading-snug', error ? 'text-danger' : 'text-ink-muted')}
        >
          {error ?? hint}
        </p>
      )}
    </div>
  )
}
