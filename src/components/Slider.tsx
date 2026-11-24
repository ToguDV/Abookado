import { useId } from 'react'
import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

type Formatter = (value: number) => string

function FieldHeader({
  id,
  label,
  value,
}: {
  id: string
  label: ReactNode
  value: string
}) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-3">
      {typeof label === 'string' ? (
        <label
          htmlFor={id}
          className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted"
        >
          {label}
        </label>
      ) : (
        <span className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">{label}</span>
      )}
      <span className="font-mono text-caption tabular-nums text-ink-soft">{value}</span>
    </div>
  )
}

/** Native `<input type="range">` styled with the accent token. */
export function Slider({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  formatValue = String,
  showValue = true,
  disabled,
  id,
  className,
}: {
  label: string
  value: number
  onChange: (value: number) => void
  min?: number
  max?: number
  step?: number
  formatValue?: Formatter
  showValue?: boolean
  disabled?: boolean
  id?: string
  className?: string
}) {
  const autoId = useId()
  const fieldId = id ?? autoId

  return (
    <div className={cn('w-full', disabled && 'opacity-40', className)}>
      {(label || showValue) && (
        <FieldHeader id={fieldId} label={label} value={showValue ? formatValue(value) : ''} />
      )}
      <input
        id={fieldId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        aria-valuetext={formatValue(value)}
        onChange={(event) => onChange(Number(event.target.value))}
        className="range-input w-full cursor-pointer disabled:cursor-not-allowed"
      />
    </div>
  )
}

/**
 * Two thumbs on one track. The inputs overlap; only the thumbs capture the
 * pointer, so either one can be dragged without stealing the other's events.
 */
export function RangeSlider({
  label,
  value,
  onChange,
  min = 0,
  max = 100,
  step = 1,
  formatValue = String,
  disabled,
  id,
  className,
}: {
  label: string
  value: [number, number]
  onChange: (value: [number, number]) => void
  min?: number
  max?: number
  step?: number
  formatValue?: Formatter
  disabled?: boolean
  id?: string
  className?: string
}) {
  const autoId = useId()
  const baseId = id ?? autoId
  const [start, end] = value
  const span = max - min || 1
  const startPercent = ((start - min) / span) * 100
  const endPercent = ((end - min) / span) * 100

  return (
    <div className={cn('w-full', disabled && 'opacity-40', className)}>
      <FieldHeader
        id={`${baseId}-start`}
        label={label}
        value={`${formatValue(start)} – ${formatValue(end)}`}
      />
      <div className="relative h-6">
        <div aria-hidden className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-line" />
        <div
          aria-hidden
          className="absolute top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-accent"
          style={{ left: `${startPercent}%`, right: `${100 - endPercent}%` }}
        />
        <input
          id={`${baseId}-start`}
          type="range"
          min={min}
          max={max}
          step={step}
          value={start}
          disabled={disabled}
          aria-label={`${label} minimum`}
          aria-valuetext={formatValue(start)}
          onChange={(event) => {
            const next = Number(event.target.value)
            onChange([Math.min(next, end - step), end])
          }}
          className="range-pair-input"
        />
        <input
          id={`${baseId}-end`}
          type="range"
          min={min}
          max={max}
          step={step}
          value={end}
          disabled={disabled}
          aria-label={`${label} maximum`}
          aria-valuetext={formatValue(end)}
          onChange={(event) => {
            const next = Number(event.target.value)
            onChange([start, Math.max(next, start + step)])
          }}
          className="range-pair-input"
        />
      </div>
    </div>
  )
}
