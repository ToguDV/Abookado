import type { ApiErrorBody, LoginRequest, LoginResponse, SessionInfo } from '../../shared/auth.ts'

export type ApiErrorCode = ApiErrorBody['error'] | 'network_error'

export class ApiError extends Error {
  readonly status: number
  readonly code: ApiErrorCode
  /** Seconds until another attempt is allowed; 0 when unknown. */
  readonly retryAfter: number

  constructor(status: number, code: ApiErrorCode, retryAfter = 0) {
    super(code)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.retryAfter = retryAfter
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response

  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      ...init,
      headers: {
        accept: 'application/json',
        ...(init.body ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
    })
  } catch {
    throw new ApiError(0, 'network_error')
  }

  if (!response.ok) {
    let body: ApiErrorBody | null = null
    try {
      body = (await response.json()) as ApiErrorBody
    } catch {
      /* a proxy or an HTML error page: keep the status */
    }

    const retryAfter = body?.retryAfter ?? Number(response.headers.get('retry-after') ?? 0)
    throw new ApiError(response.status, body?.error ?? 'server_error', retryAfter)
  }

  if (response.status === 204) return undefined as T
  return (await response.json()) as T
}

/** The session, or null when there is none. Everything else is a real failure. */
export async function getSession(): Promise<SessionInfo | null> {
  try {
    return await request<SessionInfo>('/api/auth/me')
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) return null
    throw error
  }
}

export function login(credentials: LoginRequest): Promise<LoginResponse> {
  return request<LoginResponse>('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify(credentials),
  })
}

export function logout(): Promise<void> {
  return request<void>('/api/auth/logout', { method: 'POST' })
}

/** One message per failure mode; the server never says which field was wrong. */
export function loginErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Try again.'

  if (error.code === 'network_error') {
    return 'Cannot reach the library server. Check that it is running, then try again.'
  }
  if (error.status === 401) return 'Wrong username or password.'
  if (error.status === 429) {
    const minutes = Math.ceil(error.retryAfter / 60)
    return minutes > 1
      ? `Too many attempts. Try again in about ${minutes} minutes.`
      : 'Too many attempts. Wait a minute, then try again.'
  }
  if (error.status === 400) return 'Enter a username and a password.'

  return 'Could not sign in. Try again in a moment.'
}
