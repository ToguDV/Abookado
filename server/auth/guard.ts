import type { FastifyReply, FastifyRequest } from 'fastify'
import type { Config } from '../config.ts'
import type { Db } from '../db.ts'
import { findSession, type SessionRow } from './session-store.ts'

declare module 'fastify' {
  interface FastifyRequest {
    session?: SessionRow
  }
}

/** 401 unless the request carries a live session cookie. */
export function requireSession(db: Db, config: Config) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    const token = request.cookies[config.cookieName]
    const session = token ? findSession(db, token) : null

    if (!session) {
      return reply.code(401).send({ error: 'unauthorized' })
    }

    request.session = session
  }
}
