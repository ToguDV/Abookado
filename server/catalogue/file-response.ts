import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { FastifyReply } from 'fastify'
import type { BookFormat } from '../../shared/books.ts'
import { absolutePath, type Storage } from './storage.ts'
import type { BookFile } from './repository.ts'

/**
 * One range only. Multi-range answers are `multipart/byteranges`, which no
 * reader asks for and which would mean buffering or concatenating streams for
 * a feature with no consumer. A malformed or multi-range header is ignored and
 * the whole file is sent, which is always a valid response.
 */
export type ByteRange = { start: number; end: number }

export function parseRange(header: string | undefined, size: number): ByteRange | null | 'unsatisfiable' {
  if (!header) return null

  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim())
  if (!match) return null

  const [, startText, endText] = match
  if (!startText && !endText) return null
  if (size <= 0) return 'unsatisfiable'

  if (!startText) {
    const suffix = Number(endText)
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return 'unsatisfiable'
    return { start: Math.max(0, size - suffix), end: size - 1 }
  }

  const start = Number(startText)
  if (!Number.isSafeInteger(start) || start >= size) return 'unsatisfiable'

  if (!endText) return { start, end: size - 1 }

  const end = Number(endText)
  if (!Number.isSafeInteger(end)) return null
  if (end < start) return 'unsatisfiable'
  return { start, end: Math.min(end, size - 1) }
}

/** `If-None-Match` comparison, including `*` and weak validators. */
export function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false

  return header
    .split(',')
    .map((value) => value.trim().replace(/^W\//, ''))
    .some((value) => value === '*' || value === etag)
}

/** `If-Range` only accepts a matching entity tag; dates are not emitted by this server. */
export function ifRangeMatches(header: string | undefined, etag: string): boolean {
  if (!header) return true
  return header.trim().replace(/^W\//, '') === etag
}

const MIME: Record<BookFormat, string> = {
  epub: 'application/epub+zip',
  pdf: 'application/pdf',
  azw3: 'application/vnd.amazon.ebook',
}

export function fileMime(format: BookFormat): string {
  return MIME[format]
}

/** Keep the header single-line and ASCII-safe; the real name travels in `filename*`. */
function contentDisposition(name: string, download: boolean): string {
  const fallback = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')
  const encoded = encodeURIComponent(name).replace(
    /['()*]/g,
    (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  )

  return `${download ? 'attachment' : 'inline'}; filename="${fallback}"; filename*=UTF-8''${encoded}`
}

export type FileRequest = {
  /** The raw `Range` header. */
  range?: string
  /** The raw `If-None-Match` header. */
  ifNoneMatch?: string
  /** The raw `If-Range` header. */
  ifRange?: string
  /** `?download=1` turns `inline` into `attachment`. */
  download: boolean
}

/**
 * Answers a book file with `ETag` and single-range support. The bytes stay on
 * disk: a 89 MB PDF is streamed, never buffered, and a range opens only that
 * window.
 */
export async function sendBookFile(
  reply: FastifyReply,
  storage: Storage,
  book: BookFile,
  request: FileRequest,
): Promise<void> {
  const path = absolutePath(storage, book.path)

  let size: number
  try {
    size = (await stat(path)).size
  } catch {
    await reply.code(404).send({ error: 'not_found' })
    return
  }

  const etag = `"${book.hash}"`
  reply
    .header('etag', etag)
    .header('accept-ranges', 'bytes')
    .header('content-disposition', contentDisposition(book.originalName, request.download))
    .type(fileMime(book.format))

  if (etagMatches(request.ifNoneMatch, etag)) {
    await reply.code(304).send()
    return
  }

  const rangeHeader = ifRangeMatches(request.ifRange, etag) ? request.range : undefined
  const range = parseRange(rangeHeader, size)

  if (range === 'unsatisfiable') {
    await reply
      .code(416)
      .header('content-range', `bytes */${size}`)
      .type('application/json')
      .send({ error: 'invalid_request' })
    return
  }

  if (!range) {
    reply.header('content-length', size)
    await reply.send(createReadStream(path))
    return
  }

  const length = range.end - range.start + 1
  await reply
    .code(206)
    .header('content-range', `bytes ${range.start}-${range.end}/${size}`)
    .header('content-length', length)
    .send(createReadStream(path, { start: range.start, end: range.end }))
}
