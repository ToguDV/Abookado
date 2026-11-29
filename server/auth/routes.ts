import type { FastifyInstance } from 'fastify'
import type { LoginRequest, LoginResponse } from '../../shared/auth.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { requireSession } from './guard.ts'
import { authenticate } from './service.ts'
import { deleteSession } from './session-store.ts'
import { LoginThrottle } from './throttle.ts'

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
  { db, config }: { db: Db; config: Config },
) {
  const guard = requireSession(db, config)
  const throttle = new LoginThrottle({
    limit: config.loginMaxFailures,
    windowMs: config.loginWindowMs,
  })
  const ttlSeconds = Math.floor(config.sessionTtlMs / 1000)

  const cookieOptions = {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: config.cookieSecure,
    maxAge: ttlSeconds,
  }

  app.post<{ Body: LoginRequest }>(
    '/api/auth/login',
    { schema: loginSchema },
    async (request, reply) => {
      const key = request.ip
      const retryAfter = throttle.retryAfter(key)

      if (retryAfter > 0) {
        return reply
          .code(429)
          .header('retry-after', String(retryAfter))
          .send({ error: 'too_many_attempts', retryAfter })
      }

      const result = authenticate(db, request.body.username, request.body.password, {
        ttlMs: config.sessionTtlMs,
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

    reply.clearCookie(config.cookieName, {
      path: '/',
      httpOnly: true,
      sameSite: 'lax',
      secure: config.cookieSecure,
    })

    return reply.code(204).send()
  })

  app.get('/api/auth/me', { preHandler: guard }, async (request) => {
    const session = request.session!
    return { user: { username: session.username }, expiresAt: session.expiresAt }
  })
}
