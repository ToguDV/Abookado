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
}

export function buildApp({ db, config, logger = false }: AppOptions): FastifyInstance {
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

  registerAuthRoutes(app, { db, config })
  registerBookRoutes(app, { db, config, storage })
  registerReaderRoutes(app, { db, config })

  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not_found' }))

  app.setErrorHandler((error, request, reply) => {
    const code =
      typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : ''

    if (code === 'FST_REQ_FILE_TOO_LARGE') {
      return reply.code(413).send({ error: 'file_too_large' })
    }
    if (code === 'FST_INVALID_MULTIPART_CONTENT_TYPE') {
      return reply.code(400).send({ error: 'invalid_request' })
    }

    const validation =
      typeof error === 'object' && error !== null && 'validation' in error && Boolean(error.validation)
    if (validation) return reply.code(400).send({ error: 'invalid_request' })

    request.log.error(error)
    return reply.code(500).send({ error: 'server_error' })
  })

  return app
}
