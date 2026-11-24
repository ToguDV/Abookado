import { ChevronRight } from 'lucide-react'
import { cn } from '../lib/cn'

export function AvatarButton({ name = 'Sofia Lund', className }: { name?: string; className?: string }) {
  const initials = name
    .split(' ')
    .map((part) => part[0])
    .slice(0, 2)
    .join('')

  return (
    <button
      type="button"
      aria-label={name}
      title={name}
      className={cn(
        'inline-flex items-center gap-1 rounded-full p-0.5 pr-1.5 text-ink-soft',
        'transition-colors duration-300 hover:bg-wash hover:text-ink',
        className,
      )}
    >
      <span className="grid h-8 w-8 place-items-center rounded-full bg-morning font-mono text-[11px] uppercase tracking-wide text-[#26301F] ring-1 ring-inset ring-axolotl/15">
        {initials}
      </span>
      <ChevronRight size={14} aria-hidden />
    </button>
  )
}
