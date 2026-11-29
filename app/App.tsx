import { LoginScreen } from '../src/components/LoginScreen'
import { Spinner } from '../src/components/Spinner'
import { Wordmark } from '../src/components/Wordmark'
import { useSession } from './lib/session'
import { LibraryScreen } from './screens/LibraryScreen'

export function App() {
  const { status, error, pending, signIn } = useSession()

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

  return <LibraryScreen />
}
