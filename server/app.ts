import { existsSync } from 'node:fs'
import { join } from 'node:path'
import compress from '@fastify/compress'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import Fastify, { type FastifyInstance } from 'fastify'
import type { Config } from './config.ts'
import type { Db } from './db.ts'
import { registerAuthRoutes } from './auth/routes.ts'
import { registerBookRoutes } from './catalogue/routes.ts'
import { createStorage } from './catalogue/storage.ts'
import { registerReaderRoutes } from './reader/routes.ts'
import { cacheControlFor, registerSite } from './site.ts'

export type AppOptions = {
  db: Db
  config: Config
  logger?: boolean | { level: string }
  /** The clock the session budget and the login throttle read; tests inject one. */
  now?: () => number
}

/**
 * What Node compresses: the payloads where the ratio pays for the CPU — the
 * shells, the bundles, the stylesheets, the SVG, the JSON. A book is not in this
 * table and is switched off again on its own route, so a `Range` stays the byte
 * range it claims. (`mime-db` also counts anything `application/octet-stream` as
 * compressible, which is why the vendored `.bcmap` tables are gzipped; they are
 * 169 files of CJK mapping and that is the good outcome.)
 */
const COMPRESSIBLE =
  /^(?:text\/(?!event-stream)|application\/(?:javascript|ecmascript|json|manifest\+json|xml|xhtml\+xml)|image\/svg\+xml)/u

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

  /* `globalDecompression: false`: nothing here accepts a compressed request body,
     and multipart uploads are the one thing that must not be touched.

     The plugin installs its `onRoute` hook when *it* boots, so the API routes are
     registered as a plugin below: a route added directly to this instance is
     declared before that hook exists and is never compressed. Static files are
     always compressed — `send` hands over a stream, and the threshold only
     applies to a buffered payload (ADR-0049). */
  app.register(compress, {
    globalCompression: true,
    globalDecompression: false,
    threshold: 1024,
    encodings: ['gzip'],
    customTypes: COMPRESSIBLE,
  })

  /* JSON only: no browser form can post it cross-site without a preflight. */
  app.addHook('onSend', async (request, reply, payload) => {
    /* a route may choose a cache policy (covers); everything else — `no-store` for the
       API, a year for hashed assets — comes from the one table in site.ts, and an
       error is never cacheable, not even a 404 under `/assets/` */
    if (!reply.getHeader('cache-control')) {
      reply.header(
        'cache-control',
        reply.statusCode >= 400 ? 'no-store' : cacheControlFor(request.url),
      )
    }
    reply.header('x-content-type-options', 'nosniff')
    reply.header('referrer-policy', 'no-referrer')
    return payload
  })

  app.get('/api/health', async () => ({ ok: true }))

  /* The API boots as a plugin, registered after `compress`: its `onRoute` hook is
     installed when the plugin boots, so a route declared on this instance would be
     added before the hook exists and would never be compressed (ADR-0049). */
  app.register(async (api) => {
    registerAuthRoutes(api, { db, config, now })
    registerBookRoutes(api, { db, config, storage, now })
    registerReaderRoutes(api, { db, config, now })
  })

  /* the built client, at `/` and `/components`; a checkout that never ran
     `npm run build` has nothing to serve and answers `/api` only, which is what
     `npm run dev` wants (Vite owns the client there). In production a missing
     client is a broken image, not a warning: the proxy would answer 502s for the
     app while the healthcheck stayed green. */
  if (existsSync(join(config.webRoot, 'index.html'))) {
    registerSite(app, config)
  } else if (config.isProduction) {
    throw new Error(`no built client at ${config.webRoot}: run \`npm run build\` or fix WEB_ROOT`)
  } else {
    app.log.warn({ webRoot: config.webRoot }, 'no built client to serve; /api only')
  }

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
