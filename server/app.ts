import cookie from '@fastify/cookie'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Config } from './config.ts'
import type { Db } from './db.ts'
import { registerAuthRoutes } from './auth/routes.ts'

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

  /* JSON only: no browser form can post it cross-site without a preflight. */
  app.addHook('onSend', async (_request, reply, payload) => {
    reply.header('cache-control', 'no-store')
    reply.header('x-content-type-options', 'nosniff')
    reply.header('referrer-policy', 'no-referrer')
    return payload
  })

  app.get('/api/health', async () => ({ ok: true }))

  registerAuthRoutes(app, { db, config })

  app.setNotFoundHandler((_request, reply) => reply.code(404).send({ error: 'not_found' }))

  app.setErrorHandler((error, request, reply) => {
    const validation =
      typeof error === 'object' && error !== null && 'validation' in error && Boolean(error.validation)
    if (validation) return reply.code(400).send({ error: 'invalid_request' })

    request.log.error(error)
    return reply.code(500).send({ error: 'server_error' })
  })

  return app
}
