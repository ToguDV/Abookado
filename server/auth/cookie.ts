import type { CookieSerializeOptions } from '@fastify/cookie'
import type { Config } from '../config.ts'

/**
 * The one description of the session cookie. Login, the sliding renewal and
 * logout must agree on its shape, or a renewal quietly narrows what login set.
 * `clearCookie` forces `maxAge: 0` itself, so the same options serve logout.
 */
export function sessionCookieOptions(config: Config): CookieSerializeOptions {
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: config.cookieSecure,
    maxAge: Math.floor(config.sessionTtlMs / 1000),
  }
}
