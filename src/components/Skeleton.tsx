import { cn } from '../lib/cn'

const shapes = {
  line: 'h-2.5 rounded-full',
  block: 'h-20 rounded-xl',
  circle: 'h-9 w-9 rounded-full',
  cover: 'aspect-cover rounded-lg',
  spine: 'h-[300px] w-[46px] rounded-[3px]',
} as const

export function Skeleton({
  variant = 'line',
  className,
}: {
  variant?: keyof typeof shapes
  className?: string
}) {
  return (
    <span
      aria-hidden
      className={cn('block animate-pulse bg-line/60 dark:bg-line/50', shapes[variant], className)}
    />
  )
}
