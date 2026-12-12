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
  /**
   * Ends the session on the server. `false` means the request never arrived:
   * the cookie still resolves, so the client stays signed in (ADR-0081).
   */
  signOut: () => Promise<boolean>
  /** Drops the local session after the server already refused the cookie. */
  expire: () => void
}

const SessionContext = createContext<SessionContextValue | null>(null)

/**
 * The credential `DEV_LOGIN` put in the dev server's HTML (`vite.config.ts`).
 *
 * Development only, twice over: `import.meta.env.DEV` is `false` in every
 * build, so this function is dead code that a bundle drops, and the script it
 * reads is served by Vite and never by the API. A release bundle therefore
 * cannot sign in with it, and a production server never sees it.
 */
function devCredential(): { username: string; password: string } | null {
  if (!import.meta.env.DEV) return null
  const injected = (window as Window & { __devLogin?: Record<string, unknown> }).__devLogin
  const username = typeof injected?.username === 'string' ? injected.username.trim() : ''
  const password = typeof injected?.password === 'string' ? injected.password : ''
  return username && password ? { username, password } : null
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('loading')
  const [user, setUser] = useState<SessionUser | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  /* the cookie is the source of truth: ask on load, not from storage */
  useEffect(() => {
    let active = true

    async function boot() {
      try {
        const session = await getSession()
        if (!active) return
        if (session) {
          setUser(session.user)
          setStatus('authenticated')
          return
        }
        /* in a dev loop the door is not the point: sign in with `DEV_LOGIN` if
         * the dev server injected one, and fall back to the form when it is
         * refused (a rotated credential, or a server without that owner) */
        const dev = devCredential()
        if (dev) {
          try {
            const signedIn = await login(dev)
            if (!active) return
            setUser(signedIn.user)
            setStatus('authenticated')
            return
          } catch {
            /* the form below is the fallback, and it will say why */
          }
        }

        if (!active) return
        setStatus('anonymous')
      } catch (failure) {
        if (!active) return
        /* the web client is the desktop renderer's online screen: with no
         * server there is no session to show, so the sign-in form says so */
        setError(loginErrorMessage(failure))
        setStatus('anonymous')
      }
    }

    void boot()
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
      /* a refused attempt ends nothing: the door the form was opened over may
       * be a reader that is still signed in with a cookie the server has not
       * yet disowned, and unmounting it would throw its drafts away (ADR-0081) */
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
      /* Fail closed: the row is deleted and the cookie cleared by the request
       * that just failed, so nothing has ended. A session used again slides
       * for another week (ADR-0041), so showing the door here would tell the
       * owner a credential is over while the jar still carries it (ADR-0081). */
      return false
    } finally {
      setPending(false)
    }

    setUser(null)
    setStatus('anonymous')
    setError(null)
    return true
  }, [])

  /* A 401 is the server saying the session is already gone: there is nothing
   * to end and the network is not the question (ADR-0081). */
  const expire = useCallback(() => {
    setUser(null)
    setStatus('anonymous')
    setError(null)
  }, [])

  const value = useMemo<SessionContextValue>(
    () => ({ status, user, error, pending, signIn, signOut, expire }),
    [status, user, error, pending, signIn, signOut, expire],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): SessionContextValue {
  const context = useContext(SessionContext)
  if (!context) throw new Error('useSession must be used inside <SessionProvider>')
  return context
}
