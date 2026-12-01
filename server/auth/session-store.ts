import { createHash, randomBytes } from 'node:crypto'
import type { Db } from '../db.ts'

/** A live session, joined with the owner row. */
export type SessionRow = {
  tokenHash: string
  userId: number
  username: string
  expiresAt: number
  /** True when this lookup moved `expires_at`, so the caller must re-send the cookie. */
  renewed: boolean
}

/**
 * How long a session lasts and how often it may be extended. The renewal is on
 * a budget: one write per `renewAfterMs` at most, so an ordinary request stays
 * one indexed read (ADR-0017, narrowed by ADR-0041).
 */
export type SessionPolicy = {
  ttlMs: number
  renewAfterMs: number
}

type SessionFields = {
  token_hash: string
  user_id: number
  username: string
  created_at: number
  expires_at: number
  renewed_at: number | null
}

const TOKEN_BYTES = 32

/**
 * The cookie carries a random token; the database keeps only its SHA-256.
 * A leaked database therefore cannot be replayed as a session cookie.
 */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('base64url')
}

export function createSession(
  db: Db,
  userId: number,
  ttlMs: number,
  { now = Date.now(), userAgent = null }: { now?: number; userAgent?: string | null } = {},
): { token: string; expiresAt: number } {
  const token = randomBytes(TOKEN_BYTES).toString('base64url')
  const expiresAt = now + ttlMs

  db.prepare(
    `insert into session (token_hash, user_id, created_at, expires_at, user_agent)
     values (?, ?, ?, ?, ?)`,
  ).run(hashToken(token), userId, now, expiresAt, userAgent)

  return { token, expiresAt }
}

/**
 * One indexed read. With a policy, a session that has not been touched for
 * `renewAfterMs` is extended to `now + ttlMs` in the same call and reported as
 * `renewed`, so the caller can re-send the cookie; without one it is a pure
 * read, which is what the remaining tests and helpers want.
 */
export function findSession(
  db: Db,
  token: string,
  now = Date.now(),
  policy?: SessionPolicy,
): SessionRow | null {
  const tokenHash = hashToken(token)
  const row = db
    .prepare(
      `select s.token_hash, s.user_id, s.created_at, s.expires_at, s.renewed_at, u.username
         from session s
         join user u on u.id = s.user_id
        where s.token_hash = ?`,
    )
    .get(tokenHash) as SessionFields | undefined

  if (!row) return null

  if (row.expires_at <= now) {
    deleteSession(db, token)
    return null
  }

  const renewed = policy ? renewSession(db, row, now, policy) : null

  return {
    tokenHash: row.token_hash,
    userId: row.user_id,
    username: row.username,
    expiresAt: renewed ?? row.expires_at,
    renewed: renewed !== null,
  }
}

/**
 * The renewal budget, as one `update`. A row renewed less than `renewAfterMs`
 * ago is left alone: a burst of requests on the same day is reads only.
 */
function renewSession(
  db: Db,
  row: SessionFields,
  now: number,
  policy: SessionPolicy,
): number | null {
  const lastRenewal = row.renewed_at ?? row.created_at
  if (now - lastRenewal < policy.renewAfterMs) return null

  const expiresAt = now + policy.ttlMs
  db.prepare('update session set expires_at = ?, renewed_at = ? where token_hash = ?').run(
    expiresAt,
    now,
    row.token_hash,
  )

  return expiresAt
}

export function deleteSession(db: Db, token: string): void {
  db.prepare('delete from session where token_hash = ?').run(hashToken(token))
}

export function deleteExpiredSessions(db: Db, now = Date.now()): number {
  return db.prepare('delete from session where expires_at <= ?').run(now).changes
}
