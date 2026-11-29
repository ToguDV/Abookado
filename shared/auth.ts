/**
 * The wire contract between `server/` and `app/`. Types only: this file is
 * imported by both runtimes and must stay free of Node and DOM APIs.
 */

export type SessionUser = {
  username: string
}

/** What the client knows about a live session. */
export type SessionInfo = {
  user: SessionUser
  /** Unix epoch milliseconds. The cookie is the source of truth. */
  expiresAt: number
}

export type LoginRequest = {
  username: string
  password: string
}

export type LoginResponse = SessionInfo

export type AuthErrorCode =
  | 'invalid_credentials'
  | 'too_many_attempts'
  | 'invalid_request'
  | 'unauthorized'
  | 'server_error'

export type ApiErrorBody = {
  error: AuthErrorCode
  /** Seconds until the next attempt is allowed. Only on `too_many_attempts`. */
  retryAfter?: number
}
