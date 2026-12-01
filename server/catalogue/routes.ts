import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { FastifyInstance } from 'fastify'
import {
  GENRES,
  type BookListQuery,
  type UploadBookResponse,
  type UpdateBookRequest,
} from '../../shared/books.ts'
import { requireSession } from '../auth/guard.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { detectFormat, extractMetadata } from '../import/index.ts'
import { titleFromFilename } from '../import/text.ts'
import { cleanAuthors, cleanRequired, cleanSubjects, originalNameOf } from './input.ts'
import {
  PAGE_SIZE_MAX,
  decodeCursor,
  deleteBook,
  findBookByHash,
  getBook,
  getCover,
  getFile,
  insertBook,
  listBooks,
  updateBook,
  type BookPatch,
} from './repository.ts'
import { sendBookFile } from './file-response.ts'
import {
  absolutePath,
  bookRelativePath,
  coverRelativePath,
  moveIntoPlace,
  removeFiles,
  writeBytes,
  type Storage,
} from './storage.ts'

const idParams = {
  type: 'object',
  properties: { id: { type: 'integer', minimum: 1 } },
  required: ['id'],
  additionalProperties: false,
} as const

const updateBody = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  properties: {
    title: { type: 'string', minLength: 1, maxLength: 512 },
    authors: {
      type: 'array',
      maxItems: 5,
      items: { type: 'string', minLength: 1, maxLength: 200 },
    },
    subjects: {
      type: 'array',
      maxItems: 20,
      items: { type: 'string', minLength: 1, maxLength: 120 },
    },
    /* the set is closed on purpose: an unknown genre is a 400, never new free text */
    genres: {
      type: 'array',
      maxItems: 5,
      uniqueItems: true,
      items: { type: 'string', enum: [...GENRES] },
    },
  },
} as const

type IdParams = { id: number }

/**
 * `GET /api/books` is a page, not the library (ADR-0039). Every parameter
 * narrows the same query the server already owns, so the shelf and the count
 * above it can never disagree. `limit` above `PAGE_SIZE_MAX` is a `400`, not
 * a silently shortened page: the schema and the repository agree on the most
 * a request can ask for.
 */
const listQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    q: { type: 'string', maxLength: 200 },
    format: { type: 'string', enum: ['epub', 'pdf', 'azw3'] },
    genre: { type: 'string', enum: [...GENRES] },
    needsReview: { type: 'boolean' },
    sort: { type: 'string', enum: ['added', 'reading'] },
    cursor: { type: 'string', maxLength: 200 },
    limit: { type: 'integer', minimum: 1, maximum: PAGE_SIZE_MAX },
  },
} as const

/** Node types a repeated header as `string[]`; the range helpers only take one line. */
function header(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value.join(', ') : value
}

type FileQuery = { download?: string }

const fileQuery = {
  type: 'object',
  additionalProperties: false,
  properties: { download: { type: 'string', enum: ['1', 'true'] } },
} as const

function errorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    return String(error.code)
  }
  return ''
}

export function registerBookRoutes(
  app: FastifyInstance,
  { db, config, storage, now }: { db: Db; config: Config; storage: Storage; now?: () => number },
) {
  const guard = requireSession(db, config, now)

  app.get<{ Querystring: BookListQuery }>(
    '/api/books',
    { preHandler: guard, schema: { querystring: listQuery } },
    async (request, reply) => {
      const { q, format, genre, needsReview, sort, limit } = request.query
      const after = request.query.cursor ? decodeCursor(request.query.cursor) : null

      /* a cursor the server did not mint points into an order that does not exist */
      if (request.query.cursor && !after) {
        return reply.code(400).send({ error: 'invalid_request' })
      }

      return listBooks(db, { q, format, genre, needsReview, sort, limit, after })
    },
  )

  app.get<{ Params: IdParams }>(
    '/api/books/:id',
    { preHandler: guard, schema: { params: idParams } },
    async (request, reply) => {
      const book = getBook(db, request.params.id)
      if (!book) return reply.code(404).send({ error: 'not_found' })
      return { book }
    },
  )

  app.post('/api/books', { preHandler: guard }, async (request, reply) => {
    if (!request.isMultipart()) {
      return reply.code(400).send({ error: 'invalid_request' })
    }

    const part = await request.file()
    if (!part) return reply.code(400).send({ error: 'missing_file' })

    const tempPath = join(storage.tmpDir, `upload-${randomUUID()}`)
    const hash = createHash('sha256')
    let size = 0
    let digest: string | null = null
    let bookPath: string | null = null
    let coverPath: string | null = null

    try {
      const tap = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          hash.update(chunk)
          size += chunk.length
          callback(null, chunk)
        },
      })

      await pipeline(part.file, tap, createWriteStream(tempPath))

      if (part.file.truncated || size > config.maxUploadBytes) {
        return reply.code(413).send({ error: 'file_too_large' })
      }
      if (size === 0) return reply.code(400).send({ error: 'missing_file' })

      digest = hash.digest('hex')
      const format = detectFormat(tempPath)
      if (!format) return reply.code(415).send({ error: 'unsupported_format' })

      const duplicate = findBookByHash(db, digest)
      if (duplicate) {
        return reply.send({ book: duplicate, duplicate: true } satisfies UploadBookResponse)
      }

      const metadata = extractMetadata(tempPath, format)
      const title = metadata.title ?? titleFromFilename(part.filename)
      bookPath = bookRelativePath(digest, format)

      await moveIntoPlace(storage, tempPath, bookPath)

      if (metadata.cover) {
        coverPath = coverRelativePath(digest, metadata.cover.extension)
        await writeBytes(storage, coverPath, metadata.cover.data)
      }

      const book = insertBook(db, {
        title,
        authors: metadata.authors,
        format,
        path: bookPath,
        size,
        hash: digest,
        originalName: originalNameOf(part.filename, format),
        language: metadata.language,
        coverPath,
        coverMime: metadata.cover?.mime ?? null,
        titleSource: metadata.title ? 'file' : 'filename',
        subjects: metadata.subjects,
        genres: metadata.genres,
      })

      return reply.code(201).send({ book, duplicate: false } satisfies UploadBookResponse)
    } catch (error) {
      /* a unique-constraint race: the bytes are already here, answer with them */
      if (errorCode(error).startsWith('SQLITE_CONSTRAINT')) {
        const existing = digest ? findBookByHash(db, digest) : null
        if (existing) {
          return reply.send({ book: existing, duplicate: true } satisfies UploadBookResponse)
        }
      }

      if (errorCode(error) === 'FST_REQ_FILE_TOO_LARGE') {
        return reply.code(413).send({ error: 'file_too_large' })
      }

      await removeFiles(storage, [bookPath, coverPath])
      throw error
    } finally {
      /* no-op after a successful rename */
      await unlink(tempPath).catch(() => undefined)
    }
  })

  app.patch<{ Params: IdParams; Body: UpdateBookRequest }>(
    '/api/books/:id',
    { preHandler: guard, schema: { params: idParams, body: updateBody } },
    async (request, reply) => {
      const body = request.body
      const patch: BookPatch = {}

      if (body.title !== undefined) {
        const title = cleanRequired(body.title, 512)
        if (!title) return reply.code(400).send({ error: 'invalid_request' })
        patch.title = title
      }

      if (body.authors !== undefined) {
        patch.authors = cleanAuthors(body.authors)
      }

      if (body.subjects !== undefined) {
        patch.subjects = cleanSubjects(body.subjects)
      }

      /* the schema already guarantees these are genres from the closed set */
      if (body.genres !== undefined) {
        patch.genres = body.genres
      }

      const book = updateBook(db, request.params.id, patch)
      if (!book) return reply.code(404).send({ error: 'not_found' })
      return { book }
    },
  )

  app.delete<{ Params: IdParams }>(
    '/api/books/:id',
    { preHandler: guard, schema: { params: idParams } },
    async (request, reply) => {
      const removed = deleteBook(db, request.params.id)
      if (!removed) return reply.code(404).send({ error: 'not_found' })

      await removeFiles(storage, [removed.path, removed.coverPath])
      return reply.code(204).send()
    },
  )

  app.get<{ Params: IdParams; Querystring: FileQuery }>(
    '/api/books/:id/file',
    { preHandler: guard, schema: { params: idParams, querystring: fileQuery } },
    async (request, reply) => {
      const file = getFile(db, request.params.id)
      if (!file) return reply.code(404).send({ error: 'not_found' })

      return sendBookFile(reply, storage, file, {
        range: header(request.headers.range),
        ifNoneMatch: header(request.headers['if-none-match']),
        ifRange: header(request.headers['if-range']),
        download: request.query.download === '1' || request.query.download === 'true',
      })
    },
  )

  app.get<{ Params: IdParams }>(
    '/api/books/:id/cover',
    { preHandler: guard, schema: { params: idParams } },
    async (request, reply) => {
      const cover = getCover(db, request.params.id)
      if (!cover) return reply.code(404).send({ error: 'not_found' })

      if (request.headers['if-none-match'] === cover.etag) {
        return reply.code(304).header('etag', cover.etag).send()
      }

      let data: Buffer
      try {
        data = await readFile(absolutePath(storage, cover.path))
      } catch {
        return reply.code(404).send({ error: 'not_found' })
      }

      return reply
        .header('etag', cover.etag)
        .header('cache-control', 'private, max-age=86400')
        .type(cover.mime)
        .send(data)
    },
  )
}
