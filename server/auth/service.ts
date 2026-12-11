import type { Db } from '../db.ts'
import { hashPassword, verifyDecoy, verifyPassword } from './password.ts'
import { createSession, deleteExpiredSessions } from './session-store.ts'
import type { SessionUser } from '../../shared/auth.ts'

export type LoginResult = {
  token: string
  expiresAt: number
  user: SessionUser
}

type OwnerRow = {
  id: number
  username: string
  password_hash: string
}

/**
 * One credential, one owner. Both "no such user" and "wrong password" return
 * null, and both cost one scrypt call so the response time does not reveal
 * which happened. This verifies the password and nothing more: minting a
 * session (`authenticate`) and minting a device token both start here, and
 * neither leaves the other's credential behind.
 */
export function verifyOwner(
  db: Db,
  username: string,
  password: string,
): { id: number; username: string } | null {
  const owner = db
    .prepare('select id, username, password_hash from user where username = ?')
    .get(username) as OwnerRow | undefined

  if (!owner) {
    verifyDecoy(password)
    return null
  }

  if (!verifyPassword(password, owner.password_hash)) return null

  return { id: owner.id, username: owner.username }
}

export function authenticate(
  db: Db,
  username: string,
  password: string,
  options: { ttlMs: number; now?: number; userAgent?: string | null },
): LoginResult | null {
  const owner = verifyOwner(db, username, password)
  if (!owner) return null

  const now = options.now ?? Date.now()
  deleteExpiredSessions(db, now)

  const { token, expiresAt } = createSession(db, owner.id, options.ttlMs, {
    now,
    userAgent: options.userAgent ?? null,
  })

  return { token, expiresAt, user: { username: owner.username } }
}

export function upsertOwner(
  db: Db,
  username: string,
  password: string,
  now = Date.now(),
): { created: boolean } {
  const existing = db.prepare('select id from user where id = 1').get()
  const passwordHash = hashPassword(password)

  db.prepare(
    `insert into user (id, username, password_hash, created_at, updated_at)
     values (1, ?, ?, ?, ?)
     on conflict(id) do update
       set username = excluded.username,
           password_hash = excluded.password_hash,
           updated_at = excluded.updated_at`,
  ).run(username, passwordHash, now, now)

  /* a new credential ends every session opened with the previous one, and
   * every device token minted under it: both credentials die together, so a
   * rotation on the desktop also signs the phone out */
  db.prepare('delete from session').run()
  db.prepare(
    'update device_token set revoked_at = ? where user_id = 1 and revoked_at is null',
  ).run(now)

  return { created: !existing }
}
