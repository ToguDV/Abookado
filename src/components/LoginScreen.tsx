import { Eye, EyeOff, Lock, User } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { cn } from '../lib/cn'
import { Alert } from './Alert'
import { Button } from './Button'
import { TextField } from './TextField'
import { ThemeToggle } from './ThemeToggle'
import { Wordmark } from './Wordmark'

export type LoginCredentials = {
  username: string
  password: string
}

/**
 * The door to the library, not an identity system: one username, one password,
 * no registration and no password-reset link (ADR-0011). Presentational on
 * purpose — the caller owns the request, `pending` and `error`.
 */
export function LoginScreen({
  onSubmit,
  pending = false,
  error,
  footer,
  className,
}: {
  onSubmit: (credentials: LoginCredentials) => void
  pending?: boolean
  /** Shown above the fields, typically an `Alert`. */
  error?: ReactNode
  footer?: ReactNode
  className?: string
}) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [revealed, setRevealed] = useState(false)

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (pending) return
    onSubmit({ username: username.trim(), password })
  }

  return (
    <div className={cn('flex min-h-full flex-col bg-canvas px-4 pb-8 pt-6', className)}>
      <header className="mx-auto flex w-full max-w-sheet items-center justify-between gap-3">
        <Wordmark size="small" />
        <ThemeToggle />
      </header>

      <main className="flex flex-1 items-center justify-center py-8">
        <div className="w-full max-w-auth">
          <div className="mb-6 text-center">
            <p className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">
              Private library
            </p>
            <h1 className="mt-2 font-display text-display tracking-tight text-ink">Welcome back</h1>
            <p className="mt-1.5 text-meta text-ink-soft">
              Sign in to open your shelf, your progress and your notes.
            </p>
          </div>

          <form
            onSubmit={submit}
            className="rounded-2xl bg-paper p-5 ring-1 ring-inset ring-line/80 shadow-lift"
          >
            {error && (
              <Alert tone="danger" className="mb-4">
                {error}
              </Alert>
            )}

            <div className="space-y-3.5">
              <TextField
                label="Username"
                name="username"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                autoFocus
                required
                icon={<User size={14} aria-hidden />}
                value={username}
                onChange={(event) => setUsername(event.target.value)}
              />

              <TextField
                label="Password"
                name="password"
                type={revealed ? 'text' : 'password'}
                autoComplete="current-password"
                required
                icon={<Lock size={14} aria-hidden />}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                trailing={
                  <button
                    type="button"
                    aria-label={revealed ? 'Hide password' : 'Show password'}
                    aria-pressed={revealed}
                    onClick={() => setRevealed((current) => !current)}
                    className="grid h-7 w-7 place-items-center rounded-full text-ink-muted transition-colors duration-base ease-soft hover:bg-wash hover:text-ink"
                  >
                    {revealed ? (
                      <EyeOff size={14} strokeWidth={1.7} aria-hidden />
                    ) : (
                      <Eye size={14} strokeWidth={1.7} aria-hidden />
                    )}
                  </button>
                }
              />
            </div>

            <Button type="submit" className="mt-5 w-full" disabled={pending}>
              {pending ? 'Signing in…' : 'Sign in'}
            </Button>

            <p className="mt-3.5 text-center text-caption text-ink-muted">
              One credential. No registration.
            </p>
          </form>

          {footer && <div className="mt-5 text-center">{footer}</div>}
        </div>
      </main>
    </div>
  )
}
