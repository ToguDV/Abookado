import { createHash, randomBytes } from 'node:crypto'
import type { Db } from '../db.ts'

/** A live session, joined with the owner row. */
export type SessionRow = {
  tokenHash: string
  userId: number
  username: string
  expiresAt: number
}

type SessionFields = {
  token_hash: string
  user_id: number
  username: string
  expires_at: number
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

export function findSession(db: Db, token: string, now = Date.now()): SessionRow | null {
  const tokenHash = hashToken(token)
  const row = db
    .prepare(
      `select s.token_hash, s.user_id, s.expires_at, u.username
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

  return {
    tokenHash: row.token_hash,
    userId: row.user_id,
    username: row.username,
    expiresAt: row.expires_at,
  }
}

export function deleteSession(db: Db, token: string): void {
  db.prepare('delete from session where token_hash = ?').run(hashToken(token))
}

export function deleteExpiredSessions(db: Db, now = Date.now()): number {
  return db.prepare('delete from session where expires_at <= ?').run(now).changes
}
