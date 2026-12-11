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

/**
 * A device token as the client may see it: everything except the token itself,
 * which only ever crosses the wire once, in the response that mints it. The
 * server stores only its hash, so no list or detail answer can leak it.
 */
export type DeviceInfo = {
  id: string
  label: string
  /** Unix epoch milliseconds. */
  createdAt: number
  /** Unix epoch milliseconds. */
  expiresAt: number
}

export type CreateDeviceRequest = {
  username: string
  password: string
  /** 1–64 characters; absent means the server stores "device". */
  label?: string
}

export type DeviceTokenResponse = {
  /** The bearer token, shown once. Send it as `Authorization: Bearer <token>`. */
  token: string
  device: DeviceInfo
}

export type DeviceListResponse = {
  devices: DeviceInfo[]
}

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
