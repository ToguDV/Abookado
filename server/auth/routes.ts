import type { FastifyInstance } from 'fastify'
import type { LoginRequest, LoginResponse } from '../../shared/auth.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { sessionCookieOptions } from './cookie.ts'
import { requireSession } from './guard.ts'
import { authenticate } from './service.ts'
import { deleteSession } from './session-store.ts'
import { LoginThrottle, clientAddress } from './throttle.ts'

const loginSchema = {
  body: {
    type: 'object',
    required: ['username', 'password'],
    additionalProperties: false,
    properties: {
      username: { type: 'string', minLength: 1, maxLength: 64 },
      password: { type: 'string', minLength: 1, maxLength: 256 },
    },
  },
} as const

export function registerAuthRoutes(
  app: FastifyInstance,
  { db, config, now = Date.now }: { db: Db; config: Config; now?: () => number },
) {
  const guard = requireSession(db, config, now)
  /* one throttle for the only door there is: the budget is per address */
  const throttle = new LoginThrottle(db, {
    limit: config.loginMaxFailures,
    windowMs: config.loginWindowMs,
    now,
  })

  const cookieOptions = sessionCookieOptions(config)

  app.post<{ Body: LoginRequest }>(
    '/api/auth/login',
    { schema: loginSchema },
    async (request, reply) => {
      const key = clientAddress(request, config.trustProxy)
      const admission = throttle.admit(key)

      if (!admission.admitted) {
        return reply
          .code(429)
          .header('retry-after', String(admission.retryAfter))
          .send({ error: 'too_many_attempts', retryAfter: admission.retryAfter })
      }

      const result = authenticate(db, request.body.username, request.body.password, {
        ttlMs: config.sessionTtlMs,
        now: now(),
        userAgent: request.headers['user-agent'] ?? null,
      })

      if (!result) {
        throttle.fail(key)
        return reply.code(401).send({ error: 'invalid_credentials' })
      }

      throttle.reset(key)
      reply.setCookie(config.cookieName, result.token, cookieOptions)

      const body: LoginResponse = { user: result.user, expiresAt: result.expiresAt }
      return reply.send(body)
    },
  )

  app.post('/api/auth/logout', async (request, reply) => {
    const token = request.cookies[config.cookieName]
    if (token) deleteSession(db, token)

    reply.clearCookie(config.cookieName, cookieOptions)

    return reply.code(204).send()
  })

  app.get('/api/auth/me', { preHandler: guard }, async (request) => {
    /* the sliding session is the only credential there is */
    const session = request.session!
    return { user: { username: session.username }, expiresAt: session.expiresAt }
  })
}
