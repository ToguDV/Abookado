import type {
  AuthErrorCode,
  LoginRequest,
  LoginResponse,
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
  type UpdateBookRequest,
  type UploadBookResponse,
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

type ErrorBody = {
  error?: ApiErrorCode
  retryAfter?: number
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response

  /* a FormData body carries its own boundary: setting a JSON type would break it */
  const form = typeof FormData !== 'undefined' && init.body instanceof FormData

  try {
    response = await fetch(path, {
      credentials: 'same-origin',
      ...init,
      headers: {
        accept: 'application/json',
        ...(init.body && !form ? { 'content-type': 'application/json' } : {}),
        ...init.headers,
      },
    })
  } catch {
    throw new ApiError(0, 'network_error')
  }

  if (!response.ok) {
    let body: ErrorBody | null = null
    try {
      body = (await response.json()) as ErrorBody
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

/* ------------------------------------------------------------ catalogue -- */

export function listBooks(query: BookListQuery = {}): Promise<BookListResponse> {
  const params = new URLSearchParams()

  if (query.q) params.set('q', query.q)
  if (query.format) params.set('format', query.format)
  if (query.genre) params.set('genre', query.genre)
  /* both values are a filter, so `false` travels too: "needs review" and
     "already classified" are two different shelves */
  if (query.needsReview !== undefined) params.set('needsReview', String(query.needsReview))
  if (query.sort) params.set('sort', query.sort)
  if (query.limit) params.set('limit', String(query.limit))
  /* the cursor is opaque: it is put back exactly as the server minted it */
  if (query.cursor) params.set('cursor', query.cursor)

  const search = params.toString()
  return request<BookListResponse>(`/api/books${search ? `?${search}` : ''}`)
}

export function getBook(id: number): Promise<BookDetail> {
  return request<BookResponse>(`/api/books/${id}`).then((response) => response.book)
}

export function updateBook(id: number, patch: UpdateBookRequest): Promise<BookDetail> {
  return request<BookResponse>(`/api/books/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  }).then((response) => response.book)
}

export function deleteBook(id: number): Promise<void> {
  return request<void>(`/api/books/${id}`, { method: 'DELETE' })
}

/**
 * The jacket in force, at one of the ladder's widths or — with no width — the
 * stored file itself (ADR-0053).
 *
 * The width is in *device* pixels, not CSS px: a `srcSet` carries the ladder and
 * `sizes` the box, and the browser picks the rung its screen needs. That is the
 * whole point of the parameter — the route renders the jacket once at the size
 * it is painted, so nine tenths of it is not thrown away by the compositor on
 * every frame.
 */
export function coverUrl(id: number, version = 0, width?: CoverWidth): string {
  const size = width === undefined ? '' : `&w=${width}`
  return `/api/books/${id}/cover?v=${version}${size}`
}

/** The whole ladder as a `srcSet`, for a component that can say how wide it draws. */
export function coverSrcSet(id: number, version = 0): string {
  return COVER_WIDTHS.map((width) => `${coverUrl(id, version, width)} ${width}w`).join(', ')
}

/**
 * The owner's own jacket (ADR-0044). The version the answer carries is what the
 * shelf folds into the URL, so the image on screen is the one just uploaded.
 *
 * `coverVersion` is the version this upload was decided against: passing it makes
 * the write conditional, and a `409 cover_conflict` says the jacket moved
 * meanwhile instead of silently replacing it. Leaving it out is the
 * unconditional write an older shell sends (ADR-0080).
 */
export async function uploadCover(
  id: number,
  file: File,
  coverVersion?: number,
): Promise<BookDetail> {
  const body = new FormData()
  body.append('cover', file, file.name || 'cover')

  const query = coverVersion === undefined ? '' : `?coverVersion=${coverVersion}`
  return request<BookResponse>(`/api/books/${id}/cover${query}`, { method: 'PUT', body }).then(
    (response) => response.book,
  )
}

/** Removes the owner's image; the file's own cover comes back if it had one. */
export function removeCover(id: number): Promise<BookDetail> {
  return request<BookResponse>(`/api/books/${id}/cover`, { method: 'DELETE' }).then(
    (response) => response.book,
  )
}

export function bookFileUrl(id: number, download = false): string {
  return `/api/books/${id}/file${download ? '?download=1' : ''}`
}

/**
 * The file route is authenticated, so a plain `<a download>` works for saving
 * but not for reporting progress. Read the stream into memory (the engine wants
 * a whole `File` anyway, ADR-0014) and report bytes as they arrive.
 */
export async function downloadBookFile(
  id: number,
  handlers: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<File> {
  let response: Response

  try {
    response = await fetch(bookFileUrl(id), {
      credentials: 'same-origin',
      signal: handlers.signal,
      headers: { accept: 'application/epub+zip, application/pdf, application/vnd.amazon.ebook' },
    })
  } catch (error) {
    if (handlers.signal?.aborted) throw error
    throw new ApiError(0, 'network_error')
  }

  if (!response.ok) {
    let body: ErrorBody | null = null
    try {
      body = (await response.json()) as ErrorBody
    } catch {
      /* keep the status when the body is not JSON */
    }
    throw new ApiError(response.status, body?.error ?? 'server_error')
  }

  const mime = response.headers.get('content-type') ?? 'application/octet-stream'
  const name = filenameFromDisposition(response.headers.get('content-disposition')) ?? `book-${id}`
  const total = Number(response.headers.get('content-length') ?? 0)
  const reader = response.body?.getReader()

  if (!reader) {
    const buffer = await response.arrayBuffer()
    handlers.onProgress?.(1)
    return new File([buffer], name, { type: mime })
  }

  const chunks: Uint8Array[] = []
  let received = 0

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value)
    received += value.length
    if (total > 0) handlers.onProgress?.(Math.min(1, received / total))
  }

  handlers.onProgress?.(1)
  return new File(chunks as BlobPart[], name, { type: mime })
}

function filenameFromDisposition(header: string | null): string | null {
  if (!header) return null

  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1])
    } catch {
      /* fall through to the ASCII form */
    }
  }

  return /filename="([^"]+)"/i.exec(header)?.[1] ?? null
}

/**
 * `fetch` cannot report upload progress, and importing a 65 MB book over a
 * network is exactly when progress matters. XHR sends the cookie because it is
 * same-origin.
 */
export function uploadBook(
  file: File,
  handlers: { onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<UploadBookResponse> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest()
    request.open('POST', '/api/books')
    request.responseType = 'json'

    let settled = false
    const fail = (error: ApiError) => {
      if (settled) return
      settled = true
      reject(error)
    }

    request.upload.addEventListener('progress', (event) => {
      if (event.lengthComputable) handlers.onProgress?.(event.loaded / event.total)
    })

    request.addEventListener('load', () => {
      const body = request.response as UploadBookResponse | ErrorBody | null
      if (request.status >= 200 && request.status < 300) {
        settled = true
        resolve(body as UploadBookResponse)
      } else {
        fail(new ApiError(request.status, (body as ErrorBody | null)?.error ?? 'server_error'))
      }
    })
    request.addEventListener('error', () => fail(new ApiError(0, 'network_error')))
    request.addEventListener('abort', () => fail(new ApiError(0, 'network_error')))

    handlers.signal?.addEventListener('abort', () => request.abort(), { once: true })

    const form = new FormData()
    form.append('file', file)
    request.send(form)
  })
}

/* ---------------------------------------------------------- reader data -- */

export function getProgress(bookId: number): Promise<ReadingProgress | null> {
  return request<ProgressResponse>(`/api/books/${bookId}/progress`).then(
    (response) => response.progress,
  )
}

/**
 * A refused write (`applied: false`) is still a success: the server keeps the
 * newer position it already had. `keepalive` lets the close/pagehide flush
 * survive unload; `signal` lets a caller bound a hung request.
 */
export function saveProgress(
  bookId: number,
  progress: SaveProgressRequest,
  options: { keepalive?: boolean; signal?: AbortSignal } = {},
): Promise<{ progress: ReadingProgress; applied: boolean }> {
  return request<ProgressResponse>(`/api/books/${bookId}/progress`, {
    method: 'PUT',
    body: JSON.stringify(progress),
    keepalive: options.keepalive,
    signal: options.signal,
  }).then((response) => ({
    progress: response.progress as ReadingProgress,
    applied: response.applied ?? true,
  }))
}

/**
 * Every annotation of a book. The route answers a page (ADR-0047) and the reader
 * paints all of them, so the pages are walked here instead of in each caller: a
 * book with five hundred notes is a handful of bounded answers, not one big one.
 * A cursor that repeats itself ends the walk — the server never mints one, but a
 * loop that cannot terminate is not a bug to discover in the field.
 */
/** The route's ceiling (`ANNOTATION_PAGE_SIZE_MAX` in `server/reader/repository.ts`). */
const ANNOTATION_PAGE_LIMIT = 500

export async function listAnnotations(bookId: number): Promise<ReaderAnnotation[]> {
  /* keyed by id, because the order is `(createdAt, id)` and a revived
     annotation can move its capture time: deduping here means a walk that
     overlaps a write still hands the reader one row per annotation */
  const annotations = new Map<string, ReaderAnnotation>()
  const cursors = new Set<string>()

  let cursor: string | null = null
  do {
    /* the largest page the route allows: a book with a thousand notes is two
       round trips instead of five */
    const query: string = `?limit=${ANNOTATION_PAGE_LIMIT}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
    const page = await request<AnnotationListResponse>(`/api/books/${bookId}/annotations${query}`)
    for (const annotation of page.annotations) annotations.set(annotation.id, annotation)
    cursor = page.nextCursor
    if (cursor) {
      if (cursors.has(cursor)) break
      cursors.add(cursor)
    }
  } while (cursor)

  return [...annotations.values()]
}

export function createAnnotation(
  bookId: number,
  annotation: CreateAnnotationRequest,
): Promise<ReaderAnnotation> {
  return request<AnnotationResponse>(`/api/books/${bookId}/annotations`, {
    method: 'POST',
    body: JSON.stringify(annotation),
  }).then((response) => response.annotation)
}

export function updateAnnotation(
  bookId: number,
  annotationId: string,
  patch: UpdateAnnotationRequest,
): Promise<{ annotation: ReaderAnnotation; applied: boolean }> {
  return request<UpdateAnnotationResponse>(`/api/books/${bookId}/annotations/${annotationId}`, {
    method: 'PATCH',
    body: JSON.stringify(patch),
  }).then((response) => ({
    annotation: response.annotation,
    /* a server from before the capture guard answers without the flag, and
     * then the write simply landed */
    applied: response.applied ?? true,
  }))
}

/**
 * A delete is a tombstone now, and the tombstone carries when the removal was
 * captured: without it the server would stamp "now", and a create captured
 * before the delete could not be told from one captured after (ADR-0040). The
 * route answers `204` for a live row and for a replay alike.
 */
export function deleteAnnotation(
  bookId: number,
  annotationId: string,
  query: DeleteAnnotationQuery = {},
): Promise<void> {
    const search = typeof query.deletedAt === 'number' ? `?deletedAt=${query.deletedAt}` : ''
  return request<void>(`/api/books/${bookId}/annotations/${annotationId}${search}`, {
    method: 'DELETE',
  })
}

/* -------------------------------------------------------------- messages -- */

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

export function libraryErrorMessage(error: unknown): string {
  if (!(error instanceof ApiError)) return 'Something went wrong. Try again.'

  if (error.code === 'network_error') {
    return 'Cannot reach the library server. Check that it is running, then try again.'
  }
  if (error.status === 401) return 'Your session ended. Sign in again.'
  if (error.status === 413) return 'That file is larger than the server accepts.'
  /* the code first: a 415 is the book importer's answer or the cover's, and the
     sentence that explains it depends on which one refused */
  if (error.code === 'unsupported_image') return 'That image is not a PNG, JPEG, WebP or GIF.'
  /* a conditional cover write that lost its race: the jacket on the server is not
     the one this request was decided against, and re-reading it is the repair */
  if (error.code === 'cover_conflict') {
    return 'The cover changed on another device. Try again and it will be applied.'
  }
  if (error.status === 415) return 'Only EPUB, PDF and AZW3 files can be imported.'
  if (error.status === 404) return 'That book is no longer in the library.'
  if (error.code === 'unsupported_format') return 'Only EPUB, PDF and AZW3 files can be imported.'
  if (error.code === 'file_too_large') return 'That file is larger than the server accepts.'

  return 'The library could not be updated. Try again in a moment.'
}
