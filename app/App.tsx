import { useEffect, useState } from 'react'
import { LoginScreen } from '../src/components/LoginScreen'
import { Spinner } from '../src/components/Spinner'
import { Wordmark } from '../src/components/Wordmark'
import { useSession } from './lib/session'
import { LibraryScreen } from './screens/LibraryScreen'
import { ReaderScreen } from './screens/ReaderScreen'

/** `?book=12` is the reader's URL; it is the first thing the app needed one for. */
function bookFromUrl(): number | null {
  const value = new URLSearchParams(window.location.search).get('book')
  const id = value === null ? Number.NaN : Number(value)
  return Number.isInteger(id) && id > 0 ? id : null
}

export function App() {
  const { status, error, pending, signIn } = useSession()
  const [bookId, setBookId] = useState<number | null>(bookFromUrl)

  useEffect(() => {
    const sync = () => setBookId(bookFromUrl())
    window.addEventListener('popstate', sync)
    return () => window.removeEventListener('popstate', sync)
  }, [])

  function openBook(id: number) {
    const url = new URL(window.location.href)
    url.searchParams.set('book', String(id))
    window.history.pushState({ book: id }, '', url)
    setBookId(id)
  }

  function closeReader() {
    const url = new URL(window.location.href)
    url.searchParams.delete('book')
    window.history.replaceState({}, '', url)
    setBookId(null)
  }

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

  if (bookId !== null) {
    return <ReaderScreen bookId={bookId} onClose={closeReader} />
  }

  return <LibraryScreen onRead={openBook} />
}
