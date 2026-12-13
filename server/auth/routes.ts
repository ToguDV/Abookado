import type { FastifyInstance } from 'fastify'
import type {
  CreateDeviceRequest,
  DeviceListResponse,
  DeviceTokenResponse,
  LoginRequest,
  LoginResponse,
} from '../../shared/auth.ts'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { sessionCookieOptions } from './cookie.ts'
import { listDeviceTokens, mintDeviceToken, revokeDeviceToken } from './device.ts'
import { requireSession } from './guard.ts'
import { authenticate, verifyOwner } from './service.ts'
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

const createDeviceSchema = {
  body: {
    type: 'object',
    required: ['username', 'password'],
    additionalProperties: false,
    properties: {
      username: { type: 'string', minLength: 1, maxLength: 64 },
      password: { type: 'string', minLength: 1, maxLength: 256 },
      label: { type: 'string', minLength: 1, maxLength: 64 },
    },
  },
} as const

const deviceParams = {
  type: 'object',
  required: ['id'],
  additionalProperties: false,
  properties: {
    id: { type: 'string', minLength: 1, maxLength: 64 },
  },
} as const

export function registerAuthRoutes(
  app: FastifyInstance,
  { db, config, now = Date.now }: { db: Db; config: Config; now?: () => number },
) {
  const guard = requireSession(db, config, now)
  /* one throttle, shared by login and device minting: the budget is per
   * address, whichever door the guesses arrive at */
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

  /* The native client's sign-in. Same throttle, same error codes as login —
   * an attacker guessing here spends the same budget as guessing there — but
   * no session is created and no cookie is set: the response token is the
   * credential, and the phone keeps it in its secure store. */
  app.post<{ Body: CreateDeviceRequest }>(
    '/api/auth/device',
    { schema: createDeviceSchema },
    async (request, reply) => {
      const key = clientAddress(request, config.trustProxy)
      const admission = throttle.admit(key)

      if (!admission.admitted) {
        return reply
          .code(429)
          .header('retry-after', String(admission.retryAfter))
          .send({ error: 'too_many_attempts', retryAfter: admission.retryAfter })
      }

      const owner = verifyOwner(db, request.body.username, request.body.password)

      if (!owner) {
        throttle.fail(key)
        return reply.code(401).send({ error: 'invalid_credentials' })
      }

      throttle.reset(key)

      const { token, device } = mintDeviceToken(db, owner.id, {
        ttlMs: config.deviceTokenTtlMs,
        label: request.body.label ?? 'device',
        now: now(),
      })

      const body: DeviceTokenResponse = { token, device }
      return reply.code(201).send(body)
    },
  )

  app.get('/api/auth/devices', { preHandler: guard }, async (request) => {
    /* either credential may ask: the web session manages the phone, and the
     * phone may list itself */
    const userId = request.device?.userId ?? request.session!.userId
    const body: DeviceListResponse = { devices: listDeviceTokens(db, userId) }
    return body
  })

  app.delete<{ Params: { id: string } }>(
    '/api/auth/devices/:id',
    { preHandler: guard, schema: { params: deviceParams } },
    async (request, reply) => {
      const userId = request.device?.userId ?? request.session!.userId
      revokeDeviceToken(db, userId, request.params.id, now())
      /* 204 whether the token was live, already revoked, or never existed:
       * the outcome the owner asked for is the same */
      return reply.code(204).send()
    },
  )

  app.post('/api/auth/logout', async (request, reply) => {
    const token = request.cookies[config.cookieName]
    if (token) deleteSession(db, token)

    reply.clearCookie(config.cookieName, cookieOptions)

    return reply.code(204).send()
  })

  app.get('/api/auth/me', { preHandler: guard }, async (request) => {
    /* the expiresAt of whichever credential authenticated the request: the
     * sliding session's, or the device token's fixed one */
    const principal = request.device ?? request.session!
    return { user: { username: principal.username }, expiresAt: principal.expiresAt }
  })
}
