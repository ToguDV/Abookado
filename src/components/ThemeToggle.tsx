import { Moon, Sun } from 'lucide-react'
import { useTheme, type Theme } from '../lib/theme'
import { cn } from '../lib/cn'

const options: { value: Theme; label: string; icon: typeof Sun }[] = [
  { value: 'light', label: 'Light theme', icon: Sun },
  { value: 'dark', label: 'Dark theme', icon: Moon },
]

export function ThemeToggle({ className }: { className?: string }) {
  const { theme, setTheme } = useTheme()

  return (
    <div
      role="group"
      aria-label="Color theme"
      className={cn(
        'inline-flex items-center gap-0.5 rounded-full bg-shell p-0.5 ring-1 ring-inset ring-line/80',
        className,
      )}
    >
      {options.map(({ value, label, icon: Icon }) => {
        const active = theme === value
        return (
          <button
            key={value}
            type="button"
            aria-label={label}
            aria-pressed={active}
            title={label}
            onClick={() => setTheme(value)}
            className={cn(
              'grid h-8 w-8 place-items-center rounded-full transition-colors duration-base ease-soft',
              active ? 'bg-accent text-on-accent' : 'text-ink-muted hover:text-ink',
            )}
          >
            <Icon size={14} strokeWidth={1.7} aria-hidden />
          </button>
        )
      })}
    </div>
  )
}
