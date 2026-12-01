import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Config } from './config.ts'
import type { Db } from './db.ts'
import { registerAuthRoutes } from './auth/routes.ts'
import { registerBookRoutes } from './catalogue/routes.ts'
import { createStorage } from './catalogue/storage.ts'
import { registerReaderRoutes } from './reader/routes.ts'

export type AppOptions = {
  db: Db
  config: Config
  logger?: boolean | { level: string }
  /** The clock the session budget and the login throttle read; tests inject one. */
  now?: () => number
}

/**
 * Stable body code for a framework-level client error. Never derived from `error.message`:
 * the client switches on these strings, so they must not change with the wording.
 */
function clientErrorCode(statusCode: number): string {
  if (statusCode === 401) return 'unauthorized'
  if (statusCode === 404) return 'not_found'
  if (statusCode === 413) return 'body_too_large'
  return 'invalid_request'
}

export function buildApp({ db, config, logger = false, now }: AppOptions): FastifyInstance {
  const app = Fastify({
    logger,
    trustProxy: config.trustProxy,
    bodyLimit: 64 * 1024,
    ajv: { customOptions: { removeAdditional: false } },
  })

  app.register(cookie)
  app.register(multipart, {
    limits: {
      fileSize: config.maxUploadBytes,
      files: 1,
      fields: 4,
      parts: 8,
    },
  })

  const storage = createStorage(config.dataDir)

  /* JSON only: no browser form can post it cross-site without a preflight. */
  app.addHook('onSend', async (_request, reply, payload) => {
    /* a route may choose a cache policy (covers, files); everything else is private */
    if (!reply.getHeader('cache-control')) reply.header('cache-control', 'no-store')
    reply.header('x-content-type-options', 'nosniff')
    reply.header('referrer-policy', 'no-referrer')
    return payload
  })

  app.get('/api/health', async () => ({ ok: true }))

  registerAuthRoutes(app, { db, config, now })
  registerBookRoutes(app, { db, config, storage, now })
  registerReaderRoutes(app, { db, config, now })

  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not_found' }))

  app.setErrorHandler((error, request, reply) => {
    const code =
      typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''

    if (code === 'FST_REQ_FILE_TOO_LARGE') {
      request.log.warn(error)
      return reply.code(413).send({ error: 'file_too_large' })
    }
    if (code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') {
      request.log.warn(error)
      return reply.code(400).send({ error: 'invalid_request' })
    }

    const validation =
      typeof error === 'object' && error !== null && 'validation' in error && Boolean(error.validation)
    if (validation) {
      request.log.warn(error)
      return reply.code(400).send({ error: 'invalid_request' })
    }

    /* Fastify stamps parser failures (malformed JSON, empty JSON body, unsupported media
       type) and body-limit overflows with a 4xx `statusCode`. Honour it so a client mistake
       is not reported as a server fault. The body stays a stable code, never the message. */
    const statusCode =
      typeof error === 'object' && error !== null && 'statusCode' in error
        ? Number(error.statusCode)
        : 0

    if (statusCode >= 400 && statusCode < 500) {
      request.log.warn(error)
      return reply.code(statusCode).send({ error: clientErrorCode(statusCode) })
    }

    request.log.error(error)
    return reply.code(500).send({ error: 'server_error' })
  })

  return app
}
