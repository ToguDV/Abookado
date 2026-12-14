import palette from '../lib/palette.json'
import { cn } from '../lib/cn'

export function Wordmark({
  className,
  size = 'default',
}: {
  className?: string
  size?: 'default' | 'small'
}) {
  return (
    <span className={cn('inline-flex select-none items-center gap-2', className)}>
      <svg width={size === 'small' ? 18 : 22} height={size === 'small' ? 18 : 22} viewBox="0 0 24 24" aria-hidden>
        <rect x="3.2" y="9.5" width="3.4" height="9.5" rx="1.2" fill={palette.axolotl} />
        <rect x="8.6" y="5.5" width="3.4" height="13.5" rx="1.2" fill={palette.morning} />
        <rect x="14" y="8.5" width="3.4" height="10.5" rx="1.2" fill={palette.axolotl} />
        <path d="M2.4 20.6h19.2" stroke={palette.axolotl} strokeWidth="1.3" strokeLinecap="round" />
      </svg>
      <span
        className={cn(
          'font-display tracking-tight text-ink',
          size === 'small' ? 'text-lead' : 'text-headline',
        )}
      >
        Abookado
      </span>
    </span>
  )
}
