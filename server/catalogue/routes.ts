import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { readFile, rename, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { FastifyInstance } from 'fastify'
import {
  GENRES,
  isCoverWidth,
  type BookListQuery,
  type CoverWidth,
  type CoverWriteQuery,
  type UploadBookResponse,
  type UpdateBookRequest,
} from '../../shared/books.ts'
import { requireSession } from '../auth/guard.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { fitCover } from '../import/cover.ts'
import { detectFormat, extractMetadata } from '../import/index.ts'
import { imageType } from '../import/image.ts'
import { titleFromFilename } from '../import/text.ts'
import { cleanAuthors, cleanRequired, cleanSubjects, originalNameOf } from './input.ts'
import {
  PAGE_SIZE_MAX,
  clearOwnerCover,
  decodeCursor,
  deleteBook,
  findBookByHash,
  getBook,
  getBookHash,
  getCover,
  getFile,
  insertBook,
  listBooks,
  setOwnerCover,
  updateBook,
  type BookPatch,
} from './repository.ts'
import { etagMatches, sendBookFile } from './file-response.ts'
import { referencedPaths } from './orphans.ts'
import { coverEtag, coverRendition } from './rendition.ts'
import {
  absolutePath,
  bookRelativePath,
  coverRelativePath,
  customCoverRelativePath,
  moveIntoPlace,
  replaceBytes,
  type RemoveFailure,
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
    cursor: { type: 'string', minLength: 1, maxLength: 200 },
    limit: { type: 'integer', minimum: 1, maximum: PAGE_SIZE_MAX },
  },
} as const

/** Node types a repeated header as `string[]`; the range helpers only take one line. */
function header(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value.join(', ') : value
}

type FileQuery = { download?: string }

type CoverQuery = { w?: string }

/**
 * The cover's own query: `v` is the cache-buster the client has always sent, and
 * `w` one of the ladder's widths (ADR-0053). Unknown parameters are tolerated —
 * a jacket is an `<img>`, and refusing one over a stray token turns a cover into
 * a broken image for no gain. An unknown *width* is refused below.
 */
const coverQuery = {
  type: 'object',
  additionalProperties: true,
  properties: { w: { type: 'string' } },
} as const

const fileQuery = {
  type: 'object',
  additionalProperties: false,
  properties: { download: { type: 'string', enum: ['1', 'true'] } },
} as const

/** `coverVersion` is a number on the wire; anything else is the client disagreeing. */
const coverWriteQuery = {
  type: 'object',
  additionalProperties: false,
  properties: { coverVersion: { type: 'integer', minimum: 0 } },
} as const

/**
 * `?w=` as one of the ladder's widths: `null` when the client asked for the
 * stored file (every client before the ladder did), `'invalid'` when it asked
 * for a size the server will not render.
 */
function widthOf(raw: string | undefined): CoverWidth | null | 'invalid' {
  if (raw === undefined || raw === '') return null
  const width = Number(raw)
  if (!Number.isInteger(width) || !isCoverWidth(width)) return 'invalid'
  return width
}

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

  /**
   * The row is already committed by the time a file goes away, so a failed
   * unlink cannot undo the request — but it must not pass for a clean one either:
   * the bytes are a blob no row names, and `npm run gc` is what reclaims it
   * (ADR-0075).
   *
   * A path is content-addressed, so a concurrent request can commit a row naming
   * this very path while cleanup is pending. Candidates are therefore staged in
   * `tmp/` first, the table is read again, and a path a row now names is put back
   * before anything is unlinked — the same two-phase rule `reclaimOrphans` uses.
   */
  async function discardFiles(relatives: Array<string | null>): Promise<void> {
    const failures: RemoveFailure[] = []
    const staged: Array<{ relative: string; staged: string }> = []

    for (const relative of new Set(relatives.filter((value): value is string => Boolean(value)))) {
      const stagedPath = join(storage.tmpDir, `discard-${randomUUID()}`)
      try {
        await rename(absolutePath(storage, relative), stagedPath)
        staged.push({ relative, staged: stagedPath })
      } catch (error) {
        const code = errorCode(error)
        /* a missing file is already the desired state */
        if (code !== 'ENOENT') failures.push({ path: relative, code: code || 'unknown' })
      }
    }

    const referenced = referencedPaths(db)
    for (const entry of staged) {
      if (referenced.has(entry.relative)) {
        try {
          await rename(entry.staged, absolutePath(storage, entry.relative))
        } catch (error) {
          failures.push({ path: entry.relative, code: errorCode(error) || 'unknown' })
        }
        continue
      }

      try {
        await unlink(entry.staged)
      } catch (error) {
        const code = errorCode(error)
        if (code !== 'ENOENT') failures.push({ path: entry.relative, code: code || 'unknown' })
      }
    }

    for (const failure of failures) {
      app.log.warn({ path: failure.path, code: failure.code }, 'stored file left behind')
    }
  }

  app.get<{ Querystring: BookListQuery }>(
    '/api/books',
    { preHandler: guard, schema: { querystring: listQuery } },
    async (request, reply) => {
      const { q, format, genre, needsReview, sort, limit } = request.query
      const after = request.query.cursor ? decodeCursor(request.query.cursor) : null

      /* FTS5 treats an embedded NUL as the end of its query string: refuse it
         consistently on both the trigram and the short-needle path */
      if (q?.includes('\u0000')) {
        return reply.code(400).send({ error: 'invalid_request' })
      }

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

      /* the jacket is capped before it is stored, never at paint time (ADR-0052) */
      const cover = metadata.cover ? await fitCover(metadata.cover) : null

      await moveIntoPlace(storage, tempPath, bookPath)

      if (cover) {
        coverPath = coverRelativePath(digest, cover.extension)
        /* the path is content-addressed, so a second import of the same file names
           this very cover: stage and rename, never truncate the jacket a row may
           already be serving (ADR-0075) */
        await replaceBytes(storage, coverPath, cover.data)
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
        coverMime: cover?.mime ?? null,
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

      /* The path is content-addressed, so the same bytes posted twice — in two
         tabs, or by a client retrying a slow upload — name one file. A row
         already pointing at these bytes owns them: the insert failed for a reason
         of our own (a full volume, a lock timeout), and unlinking here would take
         a committed book's file with it. The dedupe would then answer `duplicate`
         for ever without writing the bytes back (ADR-0075). */
      const owned = digest ? findBookByHash(db, digest) : null
      if (owned) {
        return reply.send({ book: owned, duplicate: true } satisfies UploadBookResponse)
      }

      await discardFiles([bookPath, coverPath])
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

      await discardFiles([removed.path, removed.coverPath, removed.customCoverPath])
      return reply.code(204).send()
    },
  )

  /**
   * The owner's own jacket (ADR-0044). A picture is small enough to buffer, and
   * its bytes are sniffed: the declared type and the file name are never
   * trusted. The imported cover is left on disk so `DELETE` can restore it.
   *
   * `?coverVersion=` is the write's precondition (ADR-0080): the version the
   * client read. A client that sends none — an older shell — keeps the
   * unconditional write it always had.
   */
  app.put<{ Params: IdParams; Querystring: CoverWriteQuery }>(
    '/api/books/:id/cover',
    { preHandler: guard, schema: { params: idParams, querystring: coverWriteQuery } },
    async (request, reply) => {
      const id = request.params.id
      const bookHash = getBookHash(db, id)
      if (!bookHash) return reply.code(404).send({ error: 'not_found' })
      if (!request.isMultipart()) return reply.code(400).send({ error: 'invalid_request' })

      /* the book ceiling is for books; a cover gets its own, per request */
      const part = await request.file({ limits: { fileSize: config.maxCoverBytes } })
      if (!part) return reply.code(400).send({ error: 'missing_file' })

      const data = await part.toBuffer()
      if (part.file.truncated) return reply.code(413).send({ error: 'file_too_large' })
      if (data.length === 0) return reply.code(400).send({ error: 'missing_file' })

      const image = imageType(data)
      if (!image) return reply.code(415).send({ error: 'unsupported_image' })

      /* the same cap the import applies: an owner's picture is a cover too */
      const cover = await fitCover({ data, mime: image.mime, extension: image.extension })

      const digest = createHash('sha256').update(cover.data).digest('hex')
      const path = customCoverRelativePath(bookHash, digest, cover.extension)
      /* the same picture uploaded twice names one path, and a GET may be reading
         it while this write lands: a rename replaces the whole jacket, an in-place
         write serves a fragment of it (ADR-0075) */
      await replaceBytes(storage, path, cover.data)

      const result = setOwnerCover(
        db,
        id,
        { path, mime: cover.mime },
        { expectVersion: request.query.coverVersion },
      )
      if (!result) {
        await discardFiles([path])
        return reply.code(404).send({ error: 'not_found' })
      }

      /* The version moved under this write, so the picture it would have
         displaced arrived first and stays. Its own bytes are unreferenced —
         unless the winner names that very path, which the same picture uploaded
         twice does, and unlinking it would take the cover the row points at. */
      if (!result.stored) {
        if (getCover(db, id)?.path !== path) await discardFiles([path])
        return reply.code(409).send({ error: 'cover_conflict' })
      }

      /* the image this one replaced: the new file is on disk and the row points
         at it, so the old one is unreferenced. Same bytes rewrite one path. */
      if (result.previous && result.previous !== path) {
        await discardFiles([result.previous])
      }

      return { book: result.book }
    },
  )

  /** Removing the owner's image never removes the book's: the file's cover returns. */
  app.delete<{ Params: IdParams }>(
    '/api/books/:id/cover',
    { preHandler: guard, schema: { params: idParams } },
    async (request, reply) => {
      const result = clearOwnerCover(db, request.params.id)
      if (!result) return reply.code(404).send({ error: 'not_found' })

      await discardFiles([result.removed])
      return { book: result.book }
    },
  )

  app.get<{ Params: IdParams; Querystring: FileQuery }>(
    '/api/books/:id/file',
    {
      preHandler: guard,
      schema: { params: idParams, querystring: fileQuery },
      /* belt and braces: this route serves byte ranges, and a compressed `206`
         would carry a `Content-Range` counted in uncoded octets. The book types
         are already outside the compression table; this makes the guarantee
         independent of the table (ADR-0049). */
      config: { compress: false },
    },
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

  /**
   * The jacket in force, at the stored size or at one of the ladder's widths
   * (ADR-0053). The rendition is a derivative: same book, same version, a
   * different body — so it carries the width in its tag and a `304` is only ever
   * answered for bytes the client already holds.
   */
  app.get<{ Params: IdParams; Querystring: CoverQuery }>(
    '/api/books/:id/cover',
    { preHandler: guard, schema: { params: idParams, querystring: coverQuery } },
    async (request, reply) => {
      const cover = getCover(db, request.params.id)
      if (!cover) return reply.code(404).send({ error: 'not_found' })

      /* a width outside the ladder is a client that does not agree with the
         contract: answering the full file would hide it behind a slow page */
      const width = widthOf(request.query.w)
      if (width === 'invalid') return reply.code(400).send({ error: 'invalid_request' })

      const etag = coverEtag(cover.tag, width ?? undefined)
      /* The tag and the policy are one answer, and they go on the branches that
         carry a cover only. RFC 9111 lets a `304`'s `Cache-Control` replace the
         stored one, so a revalidation that carried only the tag would let the
         instance's hook fill `no-store` and evict the jacket the ETag exists to
         keep (ADR-0020). The read below can fail, and an error is never
         cacheable: a 404 that carried this tag and this `max-age` would be a
         cached "no cover" the client revalidates for a day. */
      if (etagMatches(header(request.headers['if-none-match']), etag)) {
        return reply
          .code(304)
          .header('etag', etag)
          .header('cache-control', 'private, max-age=86400')
          .send()
      }

      const rendition = width === null ? null : await coverRendition(storage, cover, width)

      let data: Buffer
      let mime: string
      try {
        if (rendition) {
          data = rendition.data
          mime = rendition.mime
        } else {
          /* no width asked for, or a jacket sharp cannot read: the stored file */
          data = await readFile(absolutePath(storage, cover.path))
          mime = cover.mime
        }
      } catch {
        return reply.code(404).send({ error: 'not_found' })
      }

      return reply
        .header('etag', etag)
        .header('cache-control', 'private, max-age=86400')
        .type(mime)
        .send(data)
    },
  )
}
