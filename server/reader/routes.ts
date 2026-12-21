import type { FastifyInstance } from 'fastify'
import type {
  AnnotationColor,
  AnnotationKind,
  CreateAnnotationRequest,
  DeleteAnnotationQuery,
  SaveProgressRequest,
  UpdateAnnotationRequest,
} from '../../shared/reader.ts'
import { requireSession } from '../auth/guard.ts'
import type { Config } from '../config.ts'
import { cleanMultilineText, cleanText } from '../import/text.ts'
import type { Db } from '../db.ts'
import {
  ANNOTATION_PAGE_SIZE_MAX,
  bookExists,
  createAnnotation,
  decodeAnnotationCursor,
  deleteAnnotation,
  getProgress,
  listAnnotations,
  saveProgress,
  updateAnnotation,
} from './repository.ts'

/** A UUID in the 36-character shape: the client mints it, and the migration
 * gives every old row one. The version nibble is not checked (ADR-0037). */
const ANNOTATION_ID = '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'

const bookParams = {
  type: 'object',
  properties: { id: { type: 'integer', minimum: 1 } },
  required: ['id'],
  additionalProperties: false,
} as const

const annotationParams = {
  type: 'object',
  properties: {
    id: { type: 'integer', minimum: 1 },
    annotationId: { type: 'string', pattern: ANNOTATION_ID },
  },
  required: ['id', 'annotationId'],
  additionalProperties: false,
} as const

/* the client's capture of the delete, so a tombstone can be ordered against a
 * create replayed later (ADR-0040); absent means now, as it does everywhere.
 * `null` is in the union for the same reason as `createdAt`: absent has to stay
 * absent. In a querystring the literal for it is the empty value
 * (`?deletedAt=`), which Ajv coerces to null only because the union is there;
 * an integer-only schema rejects it, and a create body's `null` would be
 * coerced to 0, the epoch */
const deleteAnnotationQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    deletedAt: { type: ['integer', 'null'], minimum: 0, maximum: 4_102_444_800_000 },
  },
} as const

/* a page, not the whole list: the drawer and the reader's first paint need the
 * newest rows, and no caller may ask for an unbounded answer (ADR-0047) */
const annotationListQuery = {
  type: 'object',
  additionalProperties: false,
  properties: {
    cursor: { type: 'string', maxLength: 100 },
    limit: { type: 'integer', minimum: 1, maximum: ANNOTATION_PAGE_SIZE_MAX },
  },
} as const

const progressBody = {
  type: 'object',
  additionalProperties: false,
  required: ['cfi', 'fraction', 'section'],
  properties: {
    cfi: { type: 'string', minLength: 1, maxLength: 4096 },
    /* `null` is in the union on purpose: without it Ajv's coercion turns an
     * explicit null into 0, a position at the book's start */
    fraction: { type: ['number', 'null'], minimum: 0, maximum: 1 },
    section: { type: ['integer', 'null'], minimum: 0, maximum: 100_000 },
    /* the resource of the chapter the position sits in (ADR-0087), in the
     * form the writer's engine has it: foliate's zip-root path. Opaque here —
     * the server never parses a book */
    href: { type: 'string', minLength: 1, maxLength: 2048 },
    /* where inside that chapter the position sits (ADR-0089). A PDF omits it.
     * `null` is in the union on purpose: without it Ajv's coercion turns an
     * explicit null into 0, the chapter's first page (ADR-0089) */
    chapterFraction: { type: ['number', 'null'], minimum: 0, maximum: 1 },
    /* the client's capture time in ms; 2100 is the ceiling, the repository
     * clamps anything ahead of the server clock. `null` is in the union on
     * purpose: without it Ajv's coercion turns an explicit null into 0, which
     * would order the write as 1970 and refuse it against a stored row */
    updatedAt: { type: ['integer', 'null'], minimum: 0, maximum: 4_102_444_800_000 },
  },
} as const

const createAnnotationBody = {
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'cfi'],
  properties: {
    /* the id the client minted when it made the annotation (ADR-0037); an
     * older shell omits it and the server mints one */
    id: { type: 'string', pattern: ANNOTATION_ID },
    kind: { type: 'string', enum: ['bookmark', 'highlight', 'note'] },
    cfi: { type: 'string', minLength: 1, maxLength: 4096 },
    excerpt: { type: 'string', maxLength: 4000 },
    note: { type: 'string', maxLength: 4000 },
    color: { type: 'string', enum: ['moss', 'sage', 'sand', 'opal'] },
    /* the client's creation time in ms; 2100 is the ceiling, the repository
     * clamps anything ahead of the server clock. `null` is in the union on
     * purpose: without it Ajv's coercion turns an explicit null into 0, which
     * would date the annotation 1970 */
    createdAt: { type: ['integer', 'null'], minimum: 0, maximum: 4_102_444_800_000 },
  },
} as const

const updateAnnotationBody = {
  type: 'object',
  additionalProperties: false,
  minProperties: 1,
  /* `updatedAt` alone is not an edit: it would move the row's capture forward
   * without changing a word, and mask the next real one */
  anyOf: [{ required: ['note'] }, { required: ['color'] }],
  properties: {
    note: { type: ['string', 'null'], maxLength: 4000 },
    color: { type: 'string', enum: ['moss', 'sage', 'sand', 'opal'] },
    /* the client's capture of the edit, in ms, ordered against the row's own
     * content capture (ADR-0078). `null` is in the union for the same reason as
     * a create's `createdAt`: without it Ajv's coercion turns an explicit null
     * into 0, the epoch, and the patch could never win */
    updatedAt: { type: ['integer', 'null'], minimum: 0, maximum: 4_102_444_800_000 },
    /* the `updatedAt` the editor was opened with: a draft written against a row
     * another device has since replaced is refused, and its content capture —
     * taken at save time — cannot outrank that edit (ADR-0078). `null` is
     * "absent" for the same coercion reason as above */
    baseUpdatedAt: { type: ['integer', 'null'], minimum: 0, maximum: 4_102_444_800_000 },
  },
} as const

type BookParams = { id: number }
type AnnotationParams = { id: number; annotationId: string }

export function registerReaderRoutes(
  app: FastifyInstance,
  { db, config, now }: { db: Db; config: Config; now?: () => number },
) {
  const guard = requireSession(db, config, now)

  app.get<{ Params: BookParams }>(
    '/api/books/:id/progress',
    { preHandler: guard, schema: { params: bookParams } },
    async (request, reply) => {
      if (!bookExists(db, request.params.id)) {
        return reply.code(404).send({ error: 'not_found' })
      }
      return { progress: getProgress(db, request.params.id) }
    },
  )

  app.put<{ Params: BookParams; Body: SaveProgressRequest }>(
    '/api/books/:id/progress',
    { preHandler: guard, schema: { params: bookParams, body: progressBody } },
    async (request, reply) => {
      const cfi = cleanText(request.body.cfi, 4096)
      if (!cfi) return reply.code(400).send({ error: 'invalid_request' })
      /* the schema admits `null` on the optional fields on purpose (Ajv would
       * otherwise coerce it to 0, the epoch or the chapter's first page), but
       * the required position cannot be null: a zero would be believed */
      if (request.body.fraction === null || request.body.section === null) {
        return reply.code(400).send({ error: 'invalid_request' })
      }

      const saved = saveProgress(db, request.params.id, {
        cfi,
        fraction: request.body.fraction,
        section: request.body.section,
        /* a blank href is no href: it names no chapter, and the column's NULL
         * is what a row without one holds (ADR-0087) */
        href: cleanText(request.body.href, 2048) ?? undefined,
        chapterFraction:
          typeof request.body.chapterFraction === 'number' ? request.body.chapterFraction : undefined,
        updatedAt: typeof request.body.updatedAt === 'number' ? request.body.updatedAt : undefined,
      })
      if (!saved) return reply.code(404).send({ error: 'not_found' })
      return { progress: saved.progress, applied: saved.applied }
    },
  )

  app.get<{ Params: BookParams; Querystring: { cursor?: string; limit?: number } }>(
    '/api/books/:id/annotations',
    { preHandler: guard, schema: { params: bookParams, querystring: annotationListQuery } },
    async (request, reply) => {
      /* a cursor this server did not mint points into an order that does not
       * exist, which is a 400 rather than page two of nowhere */
      const after = request.query.cursor ? decodeAnnotationCursor(request.query.cursor) : null
      if (request.query.cursor && (!after || after.bookId !== request.params.id)) {
        return reply.code(400).send({ error: 'invalid_request' })
      }

      const page = listAnnotations(db, request.params.id, {
        limit: request.query.limit,
        after,
      })
      if (!page) return reply.code(404).send({ error: 'not_found' })
      return page
    },
  )

  app.post<{ Params: BookParams; Body: CreateAnnotationRequest }>(
    '/api/books/:id/annotations',
    { preHandler: guard, schema: { params: bookParams, body: createAnnotationBody } },
    async (request, reply) => {
      const cfi = cleanText(request.body.cfi, 4096)
      if (!cfi) return reply.code(400).send({ error: 'invalid_request' })

      const created = createAnnotation(db, request.params.id, {
        id: request.body.id,
        kind: request.body.kind as AnnotationKind,
        cfi,
        excerpt: cleanText(request.body.excerpt, 4000) ?? undefined,
        note: cleanMultilineText(request.body.note, 4000) ?? undefined,
        color: request.body.color as AnnotationColor | undefined,
        /* the schema admits `null` on purpose (Ajv would otherwise coerce it
         * to 0, the epoch); an absent capture time has to stay absent */
        createdAt: typeof request.body.createdAt === 'number' ? request.body.createdAt : undefined,
      })
      if (!created) return reply.code(404).send({ error: 'not_found' })
      /* A tombstone newer than this create keeps the id deleted: the create
       * lost to a delete made in another tab, and the client has to be told
       * rather than shown a row that is not there (ADR-0040). */
      if (created.outcome === 'deleted') return reply.code(409).send({ error: 'deleted' })
      /* 200 when the id was already stored: the same annotation, sent twice */
      return reply
        .code(created.outcome === 'created' ? 201 : 200)
        .send({ annotation: created.annotation })
    },
  )

  app.patch<{ Params: AnnotationParams; Body: UpdateAnnotationRequest }>(
    '/api/books/:id/annotations/:annotationId',
    { preHandler: guard, schema: { params: annotationParams, body: updateAnnotationBody } },
    async (request, reply) => {
      const note =
        request.body.note === undefined ? undefined : cleanMultilineText(request.body.note, 4000)

      const updated = updateAnnotation(
        db,
        request.params.id,
        request.params.annotationId,
        {
          note,
          color: request.body.color as AnnotationColor | undefined,
          /* the schema admits `null` on purpose: an absent capture time has to
           * stay absent, or the patch would be dated 1970 and never win */
          updatedAt:
            typeof request.body.updatedAt === 'number' ? request.body.updatedAt : undefined,
          /* the row version the draft was read from; absent is an older client,
           * and then the capture guard alone orders the patch */
          baseUpdatedAt:
            typeof request.body.baseUpdatedAt === 'number'
              ? request.body.baseUpdatedAt
              : undefined,
        },
      )
      if (!updated) return reply.code(404).send({ error: 'not_found' })
      /* 200 with the stored row either way: a refused patch is not an error,
       * it is the news that another tab captured a newer edit (ADR-0078) */
      return { annotation: updated.annotation, applied: updated.applied }
    },
  )

  app.delete<{ Params: AnnotationParams; Querystring: DeleteAnnotationQuery }>(
    '/api/books/:id/annotations/:annotationId',
    { preHandler: guard, schema: { params: annotationParams, querystring: deleteAnnotationQuery } },
    async (request, reply) => {
      const deleted = deleteAnnotation(
        db,
        request.params.id,
        request.params.annotationId,
        /* `null` is the empty parameter, which is the querystring's "absent" */
        request.query.deletedAt ?? undefined,
      )
      if (!deleted) return reply.code(404).send({ error: 'not_found' })
      /* 204 whether the row was live or already a tombstone: a replayed
       * delete is the same outcome, not a second event */
      return reply.code(204).send()
    },
  )
}
