/*
 * The HTTP client the phone talks to its own server with.
 *
 * Authentication is a bearer token per device (`POST /api/auth/device`), not
 * the cookie the web client keeps: a phone has no cookie jar the owner can
 * inspect or revoke, and a token in `expo-secure-store` can be listed and
 * revoked from Settings on another device (`/api/auth/devices`).
 *
 * Everything else follows `app/lib/api.ts` on purpose — same paths, same error
 * codes, same meaning for `retryAfter` — so a failure reads the same on both
 * clients and the server stays the one source of truth.
 *
 * Every request is bounded by `REQUEST_TIMEOUT_MS`: a LAN address that stopped
 * answering holds a socket for minutes otherwise, and a sign-in form that never
 * settles is worse than one that says it could not reach the server.
 */
import type {
  AuthErrorCode,
  CreateDeviceRequest,
  DeviceInfo,
  DeviceListResponse,
  DeviceTokenResponse,
  SessionInfo,
} from '../../shared/auth.ts'
import {
  COVER_WIDTHS,
  type BookDetail,
  type BookErrorCode,
  type BookListQuery,
  type BookListResponse,
  type BookResponse,
  type CoverWidth,
} from '../../shared/books.ts'
import type {
  AnnotationListResponse,
  AnnotationResponse,
  CreateAnnotationRequest,
  DeleteAnnotationQuery,
  ProgressResponse,
  ReaderAnnotation,
  ReadingProgress,
  SaveProgressRequest,
  UpdateAnnotationRequest,
  UpdateAnnotationResponse,
} from '../../shared/reader.ts'

/** `deleted` is the code of a create a newer tombstone refused (ADR-0040). */
export type ApiErrorCode = AuthErrorCode | BookErrorCode | 'network_error' | 'deleted'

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

/** 20 s: the time a LAN request may take before the app stops waiting. */
export const REQUEST_TIMEOUT_MS = 20_000

/**
 * 6 s: how long asking whether a library answers may take. It runs before a
 * password is typed, so it is deliberately shorter than a request: an address
 * nobody is listening on has to say so quickly, not hold the form for 20 s.
 */
export const PROBE_TIMEOUT_MS = 6_000

/** What `/api/health` answers: the server is up and this is a library. */
export type HealthResponse = { ok: boolean }

/** The route's ceiling (`ANNOTATION_PAGE_SIZE_MAX` in `server/reader/repository.ts`). */
const ANNOTATION_PAGE_LIMIT = 500

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>

export type ApiClientOptions = {
  /** A normalized address: `http://192.168.1.10:8787`, no trailing slash. */
  baseUrl: string
  /** The device token; `null` before sign-in, and for the mint request itself. */
  token?: string | null
  /** A `fetch` to use instead of the global one, for tests. */
  fetch?: FetchLike
  timeoutMs?: number
  /**
   * Called once when a request carrying a token is refused with `401`: the
   * token is gone or revoked, and the session provider signs the app out.
   */
  onUnauthorized?: () => void
}

type RequestOptions = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  headers?: Record<string, string>
}

type ErrorBody = {
  error?: string
  retryAfter?: number
}

/** A body Fastify generates (`{ error: "Not Found" }`) is not one of our codes. */
const ERROR_CODE = /^[a-z][a-z0-9_]*$/

export class ApiClient {
  readonly baseUrl: string
  private readonly token: string | null
  private readonly fetchImpl: FetchLike
  private readonly timeoutMs: number
  private readonly onUnauthorized: (() => void) | undefined
  private unauthorizedNotified = false

  constructor(options: ApiClientOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, '')
    this.token = options.token ?? null
    this.fetchImpl = options.fetch ?? ((url, init) => fetch(url, init))
    this.timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS
    this.onUnauthorized = options.onUnauthorized
  }

  /* ------------------------------------------------------------ plumbing -- */

  private async send(
    path: string,
    signal: AbortSignal,
    options: RequestOptions = {},
  ): Promise<Response> {
    const hasBody = options.body !== undefined

    try {
      return await this.fetchImpl(`${this.baseUrl}${path}`, {
        method: options.method ?? 'GET',
        signal,
        headers: {
          accept: 'application/json',
          ...(hasBody ? { 'content-type': 'application/json' } : {}),
          ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
          ...options.headers,
        },
        body: hasBody ? JSON.stringify(options.body) : undefined,
      })
    } catch {
      /* a timeout, a refused connection and a DNS failure are one failure here:
         the server did not answer, which is what the form needs to say */
      throw new ApiError(0, 'network_error')
    }
  }

  private async failure(response: Response): Promise<ApiError> {
    let body: ErrorBody | null = null
    try {
      body = (await response.json()) as ErrorBody
    } catch {
      /* a proxy or an HTML error page: keep the status */
    }

    const raw = body?.error
    const code: ApiErrorCode = raw && ERROR_CODE.test(raw) ? (raw as ApiErrorCode) : 'server_error'
    const header = Number(response.headers.get('retry-after') ?? 0)
    const retryAfter = body?.retryAfter ?? (Number.isFinite(header) ? header : 0)

    /* only a request that carried a credential can prove one is dead: a 401 on
       the sign-in screen means the password, not the session */
    if (response.status === 401 && this.token !== null && !this.unauthorizedNotified) {
      this.unauthorizedNotified = true
      this.onUnauthorized?.()
    }

    return new ApiError(response.status, code, retryAfter)
  }

  private async json<T>(response: Response): Promise<T> {
    if (!response.ok) throw await this.failure(response)
    if (response.status === 204) return undefined as T
    return (await response.json()) as T
  }

  /**
   * One request, bounded end to end: the signal also aborts the body read, so a
   * server that answers the headers and then stops sending is a network error
   * at 20 s rather than a spinner that never settles.
   */
  private async request<T>(path: string, options: RequestOptions = {}): Promise<T> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)

    try {
      return await this.json<T>(await this.send(path, controller.signal, options))
    } catch (failure) {
      if (failure instanceof ApiError) throw failure
      if (controller.signal.aborted) throw new ApiError(0, 'network_error')
      throw failure
    } finally {
      clearTimeout(timer)
    }
  }

  /* ---------------------------------------------------------------- auth -- */

  /** Mints a device token. The response is the only time the token crosses the wire. */
  async createDevice(credentials: CreateDeviceRequest): Promise<DeviceTokenResponse> {
    return this.request<DeviceTokenResponse>('/api/auth/device', {
      method: 'POST',
      body: credentials,
    })
  }

  /** The session behind the stored token, or a `401` the provider signs out on. */
  me(): Promise<SessionInfo> {
    return this.request<SessionInfo>('/api/auth/me')
  }

  /** `GET /api/health`: the one route that answers without a credential. */
  health(): Promise<HealthResponse> {
    return this.request<HealthResponse>('/api/health')
  }

  async listDevices(): Promise<DeviceInfo[]> {
    const body = await this.request<DeviceListResponse>('/api/auth/devices')
    return body.devices
  }

  revokeDevice(id: string): Promise<void> {
    return this.request<void>(`/api/auth/devices/${encodeURIComponent(id)}`, { method: 'DELETE' })
  }

  /* ----------------------------------------------------------- catalogue -- */

  listBooks(query: BookListQuery = {}): Promise<BookListResponse> {
    const params = new URLSearchParams()

    if (query.q) params.set('q', query.q)
    if (query.format) params.set('format', query.format)
    if (query.genre) params.set('genre', query.genre)
    /* both values are a filter: "needs review" and "already classified" are two
       different shelves, so `false` travels too */
    if (query.needsReview !== undefined) params.set('needsReview', String(query.needsReview))
    if (query.sort) params.set('sort', query.sort)
    if (query.limit) params.set('limit', String(query.limit))
    /* the cursor is opaque: it goes back exactly as the server minted it */
    if (query.cursor) params.set('cursor', query.cursor)

    const search = params.toString()
    return this.request<BookListResponse>(`/api/books${search ? `?${search}` : ''}`)
  }

  async getBook(id: number): Promise<BookDetail> {
    const body = await this.request<BookResponse>(`/api/books/${id}`)
    return body.book
  }

  /**
   * The jacket at one of the ladder's widths, or — with no width — the stored
   * file (ADR-0053). Absolute, because `Image`/`expo-image` has no origin.
   */
  coverUrl(id: number, version = 0, width?: CoverWidth): string {
    const size = width === undefined ? '' : `&w=${width}`
    return `${this.baseUrl}/api/books/${id}/cover?v=${version}${size}`
  }

  /** What an image view needs to fetch an authenticated jacket. */
  coverHeaders(): Record<string, string> {
    return {
      accept: 'image/jpeg, image/png, image/webp',
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
    }
  }

  /** The book's bytes. A downloader adds `fileHeaders()` and reads the stream. */
  fileUrl(id: number): string {
    return `${this.baseUrl}/api/books/${id}/file`
  }

  /** The file route is authenticated: a bare URL answers `401` without these. */
  fileHeaders(): Record<string, string> {
    return {
      accept: 'application/epub+zip, application/pdf, application/vnd.amazon.ebook',
      ...(this.token ? { authorization: `Bearer ${this.token}` } : {}),
    }
  }

  /* -------------------------------------------------------------- reader -- */

  async getProgress(bookId: number): Promise<ReadingProgress | null> {
    const body = await this.request<ProgressResponse>(`/api/books/${bookId}/progress`)
    return body.progress
  }

  /**
   * A refused write (`applied: false`) is still a success: the server keeps the
   * newer position it already had. `keepalive` is absent on purpose — React
   * Native's `fetch` has no such flag; a queued write is the offline store's
   * job instead.
   */
  async saveProgress(
    bookId: number,
    progress: SaveProgressRequest,
  ): Promise<{ progress: ReadingProgress; applied: boolean }> {
    const body = await this.request<ProgressResponse>(`/api/books/${bookId}/progress`, {
      method: 'PUT',
      body: progress,
    })

    return {
      progress: body.progress as ReadingProgress,
      applied: body.applied ?? true,
    }
  }

  /**
   * Every annotation of a book, walked page by page: the route answers a page
   * (ADR-0047) and the reader paints all of them. A cursor that repeats itself
   * ends the walk — a loop that cannot terminate is not a field bug.
   */
  async listAnnotations(bookId: number): Promise<ReaderAnnotation[]> {
    const annotations = new Map<string, ReaderAnnotation>()
    const cursors = new Set<string>()
    let cursor: string | null = null

    do {
      const query: string = `?limit=${ANNOTATION_PAGE_LIMIT}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      const page: AnnotationListResponse = await this.request<AnnotationListResponse>(
        `/api/books/${bookId}/annotations${query}`,
      )
      for (const annotation of page.annotations) annotations.set(annotation.id, annotation)
      cursor = page.nextCursor
      if (cursor) {
        if (cursors.has(cursor)) break
        cursors.add(cursor)
      }
    } while (cursor)

    return [...annotations.values()]
  }

  async createAnnotation(
    bookId: number,
    annotation: CreateAnnotationRequest,
  ): Promise<ReaderAnnotation> {
    const body = await this.request<AnnotationResponse>(`/api/books/${bookId}/annotations`, {
      method: 'POST',
      body: annotation,
    })
    return body.annotation
  }

  async updateAnnotation(
    bookId: number,
    annotationId: string,
    patch: UpdateAnnotationRequest,
  ): Promise<{ annotation: ReaderAnnotation; applied: boolean }> {
    const body = await this.request<UpdateAnnotationResponse>(
      `/api/books/${bookId}/annotations/${encodeURIComponent(annotationId)}`,
      { method: 'PATCH', body: patch },
    )
    return {
      annotation: body.annotation,
      /* a server from before the capture guard answers without the flag, and
       * then the write simply landed */
      applied: body.applied ?? true,
    }
  }

  /**
   * A delete is a tombstone carrying when the client captured it, so a create a
   * second device replays afterwards cannot resurrect it (ADR-0040). `204`
   * whether the row was live or already a tombstone.
   */
  deleteAnnotation(
    bookId: number,
    annotationId: string,
    query: DeleteAnnotationQuery = {},
  ): Promise<void> {
    const search = typeof query.deletedAt === 'number' ? `?deletedAt=${query.deletedAt}` : ''
    return this.request<void>(
      `/api/books/${bookId}/annotations/${encodeURIComponent(annotationId)}${search}`,
      { method: 'DELETE' },
    )
  }

}

/* -------------------------------------------------------------- messages -- */

/** One sentence per failure mode on the sign-in screen. */
export function signInErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Try again.'

  if (error.code === 'network_error') {
    return 'Cannot reach the library server. Check the address and that the server is running, then try again.'
  }
  if (error.status === 404) {
    /* a server from before device tokens: the sign-in route does not exist */
    return 'This library server is too old for the Android app. Update the server, then try again.'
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

/** One sentence per failure mode, for a screen that is not the sign-in form. */
export function libraryErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Try again.'
  if (error.code === 'network_error') {
    return 'Cannot reach the library server. Check the address and that it is running.'
  }
  if (error.status === 401) return 'Your session ended. Sign in again.'
  if (error.status === 404) return 'That book is no longer in the library.'

  return 'The library could not be read. Try again in a moment.'
}

/** The ladder `coverUrl` accepts, re-exported so a screen renders no literal. */
export { COVER_WIDTHS }

/**
 * Does a library answer at this address, before any credential is asked for?
 *
 * `POST /api/auth/device` is the first request the sign-in form makes, and a
 * wrong address, a closed port or a dead box all reach it as the same 20 s
 * timeout — after the owner has typed a password. This asks `/api/health`
 * first, which needs no credential, so the answer is about the address.
 *
 * Returns `null` when a library answered, and the sentence the form shows when
 * it did not. Three failures are told apart because they call for three
 * different fixes: nothing answered, something answered and it is not a
 * library, and a library answered that says it is not healthy.
 */
export async function probeServer(address: string, fetchImpl?: FetchLike): Promise<string | null> {
  let health: HealthResponse

  try {
    health = await new ApiClient({
      baseUrl: address,
      timeoutMs: PROBE_TIMEOUT_MS,
      fetch: fetchImpl,
    }).health()
  } catch (failure) {
    if (failure instanceof ApiError && failure.status > 0) {
      return `A server answered at ${address}, but it is not a library (HTTP ${failure.status}). Check the port: it may belong to something else.`
    }
    return `Nothing answered at ${address}. Check the address, the port and that the server is running.`
  }

  if (health.ok !== true) {
    return `The library at ${address} answered that it is not ready. Try again in a moment.`
  }
  return null
}
