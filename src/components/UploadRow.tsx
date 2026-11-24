import { Check, CircleAlert, FileText, X } from 'lucide-react'
import type { BookFormat } from '../lib/books'
import { cn } from '../lib/cn'
import { FileBadge } from './FileBadge'

export type UploadState = 'uploading' | 'done' | 'error'

export function UploadRow({
  name,
  format,
  progress,
  state = 'uploading',
  onCancel,
  className,
}: {
  name: string
  format: BookFormat
  progress: number
  state?: UploadState
  onCancel?: () => void
  className?: string
}) {
  return (
    <div
      className={cn(
        'flex w-full items-center gap-3 rounded-xl bg-paper px-2.5 py-2 ring-1 ring-inset ring-line/80',
        className,
      )}
    >
      <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-shell text-accent">
        <FileText size={14} strokeWidth={1.7} aria-hidden />
      </span>

      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="flex items-center gap-2">
          <span className="truncate text-body text-ink" title={name}>
            {name}
          </span>
          <FileBadge format={format} size="sm" />
        </span>
        <span className="h-[3px] w-full overflow-hidden rounded-full bg-opal/35 dark:bg-opal/20">
          <span
            className={cn(
              'block h-full rounded-full transition-[width] duration-slow ease-soft',
              state === 'error' ? 'bg-ink/25' : 'bg-accent',
            )}
            style={{ width: `${progress}%` }}
          />
        </span>
      </span>

      <span className="font-mono text-eyebrow tabular-nums text-ink-muted">
        {state === 'done' ? '100%' : state === 'error' ? '—' : `${Math.round(progress)}%`}
      </span>

      {state === 'done' ? (
        <span className="grid h-7 w-7 place-items-center text-accent" aria-label="Uploaded">
          <Check size={14} strokeWidth={2} aria-hidden />
        </span>
      ) : state === 'error' ? (
        <span className="grid h-7 w-7 place-items-center text-ink-soft" aria-label="Upload failed">
          <CircleAlert size={14} aria-hidden />
        </span>
      ) : null}

      <button
        type="button"
        onClick={onCancel}
        aria-label={state === 'done' ? `Remove ${name}` : `Cancel ${name}`}
        className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-ink-muted transition-colors duration-base hover:bg-wash hover:text-ink"
      >
        <X size={12} aria-hidden />
      </button>
    </div>
  )
}
