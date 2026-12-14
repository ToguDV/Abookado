import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { sessionCookieOptions } from './cookie.ts'
import { findSession, type SessionRow } from './session-store.ts'

declare module 'fastify' {
  interface FastifyRequest {
    session?: SessionRow
  }
}

/**
 * 401 unless the request carries a live session cookie.
 *
 * The cookie is the only credential the product has (ADR-0095): the browser
 * keeps it and the desktop shell's window is that same browser page, so there
 * is no second scheme to read beside it and no header that can shadow it.
 *
 * This is also where a session slides: `findSession` renews the row on a budget
 * (once per `sessionRenewMs`, not once per request) and reports it, and the new
 * `max-age` is re-sent so the cookie the browser keeps matches the row. A
 * preHandler can set that header — `reply` here is the reply that goes out.
 */
export function requireSession(db: Db, config: Config, now: () => number = Date.now) {
  const policy = { ttlMs: config.sessionTtlMs, renewAfterMs: config.sessionRenewMs }
  const cookieOptions = sessionCookieOptions(config)

  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = request.cookies[config.cookieName]
    const session = token ? findSession(db, token, now(), policy) : null

    if (!session) {
      return reply.code(401).send({ error: 'unauthorized' })
    }

    request.session = session
    if (session.renewed && token) reply.setCookie(config.cookieName, token, cookieOptions)
  }
}
