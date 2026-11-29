import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import type { SessionUser } from '../../shared/auth.ts'
import { getSession, login, loginErrorMessage, logout } from './api.ts'

type SessionStatus = 'loading' | 'anonymous' | 'authenticated'

type SessionContextValue = {
  status: SessionStatus
  user: SessionUser | null
  /** Human-readable failure from the last sign-in attempt or load. */
  error: string | null
  pending: boolean
  signIn: (username: string, password: string) => Promise<boolean>
  signOut: () => Promise<void>
}

const SessionContext = createContext<SessionContextValue | null>(null)

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('loading')
  const [user, setUser] = useState<SessionUser | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  /* the cookie is the source of truth: ask on load, not from storage */
  useEffect(() => {
    let active = true

    getSession()
      .then((session) => {
        if (!active) return
        if (session) {
          setUser(session.user)
          setStatus('authenticated')
        } else {
          setStatus('anonymous')
        }
      })
      .catch((failure: unknown) => {
        if (!active) return
        setError(loginErrorMessage(failure))
        setStatus('anonymous')
      })

    return () => {
      active = false
    }
  }, [])

  const signIn = useCallback(async (username: string, password: string) => {
    setPending(true)
    setError(null)

    try {
      const session = await login({ username, password })
      setUser(session.user)
      setStatus('authenticated')
      return true
    } catch (failure) {
      setError(loginErrorMessage(failure))
      setStatus('anonymous')
      return false
    } finally {
      setPending(false)
    }
  }, [])

  const signOut = useCallback(async () => {
    setPending(true)
    try {
      await logout()
    } catch {
      /* the cookie may survive a dead network; the row still expires server-side */
    } finally {
      setUser(null)
      setStatus('anonymous')
      setError(null)
      setPending(false)
    }
  }, [])

  const value = useMemo<SessionContextValue>(
    () => ({ status, user, error, pending, signIn, signOut }),
    [status, user, error, pending, signIn, signOut],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext)
  if (!context) throw new Error('useSession must be used inside <SessionProvider>')
  return context
}
