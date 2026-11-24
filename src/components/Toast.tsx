import { Check } from 'lucide-react'
import { cn } from '../lib/cn'

export function Toast({
  message = 'Added to shelf',
  onUndo,
  className,
}: {
  message?: string
  onUndo?: () => void
  className?: string
}) {
  return (
    <div
      role="status"
      className={cn(
        'inline-flex items-center gap-2.5 rounded-full bg-ink py-1.5 pl-1.5 pr-3 text-paper shadow-lift',
        className,
      )}
    >
      <span className="grid h-6 w-6 place-items-center rounded-full bg-jet text-tint-ink">
        <Check size={12} strokeWidth={2.4} aria-hidden />
      </span>
      <span className="text-body tracking-snug">{message}</span>
      <button
        type="button"
        onClick={onUndo}
        className="inline-flex h-6 items-center rounded-full px-1 font-mono text-eyebrow uppercase tracking-widest text-paper/70 transition-colors duration-base hover:text-paper focus-visible:outline-jet"
      >
        Undo
      </button>
    </div>
  )
}
