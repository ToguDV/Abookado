import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { sessionCookieOptions } from './cookie.ts'
import { findDeviceToken, type DeviceTokenRow } from './device.ts'
import { findSession, type SessionRow } from './session-store.ts'

declare module 'fastify' {
  interface FastifyRequest {
    session?: SessionRow
    /** Set instead of `session` when the request authenticated with a device bearer token. */
    device?: DeviceTokenRow
  }
}

/** `Bearer <token>` (the scheme is case-insensitive); anything else is not a bearer credential. */
const BEARER = /^Bearer[ \t]+(\S+)$/i

/**
 * 401 unless the request carries a live credential: a device bearer token,
 * or the session cookie.
 *
 * A device token is read first, and it is read alone: when an `Authorization`
 * header is present at all, its bearer either is a live device token or the
 * request is refused. An invalid bearer never degrades to the browser
 * session beside it — a native client that sends a stale token must be told
 * to sign in again, not silently answered as the web session it happens to
 * share a process with. Only a request with no `Authorization` header at all
 * falls through to the cookie.
 *
 * This is also where a session slides: `findSession` renews the row on a budget
 * (once per `sessionRenewMs`, not once per request) and reports it, and the new
 * `max-age` is re-sent so the cookie the browser keeps matches the row. A
 * preHandler can set that header — `reply` here is the reply that goes out.
 * A device token does not slide: its expiry is fixed at mint time.
 */
export function requireSession(db: Db, config: Config, now: () => number = Date.now) {
  const policy = { ttlMs: config.sessionTtlMs, renewAfterMs: config.sessionRenewMs }
  const cookieOptions = sessionCookieOptions(config)

  return async (request: FastifyRequest, reply: FastifyReply) => {
    const authorization = request.headers.authorization

    if (authorization !== undefined) {
      const token = BEARER.exec(authorization.trim())?.[1]
      const device = token ? findDeviceToken(db, token, now()) : null

      if (!device) {
        return reply.code(401).send({ error: 'unauthorized' })
      }

      request.device = device
      return
    }

    const token = request.cookies[config.cookieName]
    const session = token ? findSession(db, token, now(), policy) : null

    if (!session) {
      return reply.code(401).send({ error: 'unauthorized' })
    }

    request.session = session
    if (session.renewed && token) reply.setCookie(config.cookieName, token, cookieOptions)
  }
}
