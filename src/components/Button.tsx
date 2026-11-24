import type { ButtonHTMLAttributes, ReactNode } from 'react'
import { cn } from '../lib/cn'

type Variant = 'primary' | 'secondary' | 'quiet' | 'danger'

const variants: Record<Variant, string> = {
  primary: 'bg-accent text-on-accent hover:bg-accent/90',
  secondary: 'bg-paper text-ink ring-1 ring-inset ring-line hover:ring-opal hover:bg-shell',
  quiet: 'text-ink-soft hover:text-accent hover:bg-wash',
  danger: 'bg-danger text-paper hover:bg-danger/90',
}

export function Button({
  variant = 'primary',
  icon,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; icon?: ReactNode }) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex h-10 items-center justify-center gap-2 rounded-full px-4 text-body font-medium',
        'transition-colors duration-base ease-soft disabled:pointer-events-none disabled:opacity-40',
        variants[variant],
        className,
      )}
      {...rest}
    >
      {icon}
      {children}
    </button>
  )
}

type IconButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string
  variant?: 'ghost' | 'outline' | 'solid'
  size?: 'sm' | 'md'
}

export function IconButton({
  label,
  variant = 'ghost',
  size = 'md',
  className,
  children,
  ...rest
}: IconButtonProps) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        'grid shrink-0 place-items-center rounded-full transition-colors duration-base ease-soft',
        size === 'sm' ? 'h-8 w-8' : 'h-9 w-9',
        variant === 'ghost' && 'text-ink-soft hover:bg-wash hover:text-accent',
        variant === 'outline' && 'bg-paper text-ink-soft ring-1 ring-inset ring-line hover:ring-opal hover:text-accent',
        variant === 'solid' && 'bg-accent text-on-accent hover:bg-accent/90',
        className,
      )}
      {...rest}
    >
      {children}
    </button>
  )
}
