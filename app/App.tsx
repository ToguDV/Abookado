import { LibraryBig, LogOut } from 'lucide-react'
import { Button } from '../src/components/Button'
import { EmptyState } from '../src/components/EmptyState'
import { LoginScreen } from '../src/components/LoginScreen'
import { Spinner } from '../src/components/Spinner'
import { ThemeToggle } from '../src/components/ThemeToggle'
import { Wordmark } from '../src/components/Wordmark'
import { useSession } from './lib/session'

export function App() {
  const { status, user, error, pending, signIn, signOut } = useSession()

  if (status === 'loading') {
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas px-4">
        <div className="flex flex-col items-center gap-4">
          <Wordmark />
          <Spinner label="Opening your library" />
        </div>
      </div>
    )
  }

  if (status === 'anonymous') {
    return (
      <div className="min-h-dvh">
        <LoginScreen
          pending={pending}
          error={error}
          onSubmit={({ username, password }) => {
            void signIn(username, password)
          }}
          footer={
            <p className="text-caption text-ink-muted">
              Credentials live on the server. There is no account to create.
            </p>
          }
        />
      </div>
    )
  }

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="border-b border-line/80 bg-paper">
        <div className="mx-auto flex h-14 w-full max-w-sheet items-center justify-between gap-3 px-4">
          <Wordmark size="small" />
          <div className="flex items-center gap-1.5">
            <ThemeToggle />
            <Button
              variant="secondary"
              icon={<LogOut size={14} strokeWidth={1.8} aria-hidden />}
              disabled={pending}
              onClick={() => {
                void signOut()
              }}
            >
              {pending ? 'Signing out…' : 'Sign out'}
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-sheet px-4 py-10">
        <div className="mb-6">
          <p className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">
            Signed in
          </p>
          <h1 className="mt-1.5 font-display text-display tracking-tight text-ink">
            Hello, {user?.username}
          </h1>
          <p className="mt-1 text-meta text-ink-soft">
            The session cookie is live and the server recognises it.
          </p>
        </div>

        <div className="rounded-2xl bg-paper p-6 ring-1 ring-inset ring-line/80">
          <EmptyState
            compact
            icon={<LibraryBig size={18} strokeWidth={1.5} aria-hidden />}
            title="The catalogue comes next"
            description="Sign-in, the session cookie and logout work end to end. Uploads, shelves and the reader are the next milestones."
            showUpload={false}
          />
        </div>
      </main>
    </div>
  )
}
