import { randomBytes, randomUUID } from 'node:crypto'
import type { DeviceInfo } from '../../shared/auth.ts'
import type { Db } from '../db.ts'
import { hashToken } from './session-store.ts'

/**
 * A live device token, joined with the owner row. This is the server-side
 * shape; the wire only ever sees `DeviceInfo`, which has no hash in it.
 */
export type DeviceTokenRow = {
  id: string
  tokenHash: string
  userId: number
  username: string
  label: string
  createdAt: number
  lastUsedAt: number | null
  expiresAt: number
}

type DeviceFields = {
  id: string
  token_hash: string
  user_id: number
  username: string
  label: string
  created_at: number
  last_used_at: number | null
  expires_at: number
  revoked_at: number | null
}

const TOKEN_BYTES = 32
const TOKEN_PREFIX = 'ldt_'
/** `last_used_at` moves at most once an hour, so a lookup stays a pure read. */
const LAST_USED_UPDATE_MS = 60 * 60 * 1000

/**
 * Mint a device token. The client receives `ldt_` followed by 32 random bytes
 * (`base64url`) exactly once; the database keeps only the SHA-256 of the whole
 * string, as `session-store.ts` does for the cookie — a leaked database is
 * therefore not replayable as a credential.
 */
export function mintDeviceToken(
  db: Db,
  userId: number,
  { ttlMs, label, now = Date.now() }: { ttlMs: number; label: string; now?: number },
): { token: string; device: DeviceInfo } {
  const token = `${TOKEN_PREFIX}${randomBytes(TOKEN_BYTES).toString('base64url')}`
  const id = randomUUID()
  const expiresAt = now + ttlMs

  db.prepare(
    `insert into device_token
       (id, user_id, token_hash, label, created_at, last_used_at, expires_at, revoked_at)
     values (?, ?, ?, ?, ?, null, ?, null)`, 
  ).run(id, userId, hashToken(token), label, now, expiresAt)

  return {
    token,
    device: { id, label, createdAt: now, expiresAt },
  }
}

/** The mint, under its short and session-store-style names as well. */
export const mint = mintDeviceToken
export const createDeviceToken = mintDeviceToken

/**
 * One indexed read by token hash. An expired or revoked token is refused
 * outright — a revoked token never becomes valid again short of a new mint.
 * `last_used_at` is stamped here, but at most once an hour per token: inside
 * that window the lookup stays a read, which is the same budget the sliding
 * session renewal runs on (ADR-0041).
 */
export function findDeviceToken(db: Db, token: string, now = Date.now()): DeviceTokenRow | null {
  const row = db
    .prepare(
      `select d.id, d.token_hash, d.user_id, d.label, d.created_at, d.last_used_at,
              d.expires_at, d.revoked_at, u.username
         from device_token d
         join user u on u.id = d.user_id
        where d.token_hash = ?`,
    )
    .get(hashToken(token)) as DeviceFields | undefined

  if (!row || row.revoked_at !== null || row.expires_at <= now) return null

  let lastUsedAt = row.last_used_at
  if (lastUsedAt === null || now - lastUsedAt >= LAST_USED_UPDATE_MS) {
    db.prepare('update device_token set last_used_at = ? where id = ?').run(now, row.id)
    lastUsedAt = now
  }

  return {
    id: row.id,
    tokenHash: row.token_hash,
    userId: row.user_id,
    username: row.username,
    label: row.label,
    createdAt: row.created_at,
    lastUsedAt,
    expiresAt: row.expires_at,
  }
}

function toDeviceInfo(row: {
  id: string
  label: string
  created_at: number
  expires_at: number
}): DeviceInfo {
  return { id: row.id, label: row.label, createdAt: row.created_at, expiresAt: row.expires_at }
}

/**
 * The owner's devices that have not been revoked, oldest first. Revoked
 * tokens are left out: the list exists so the owner can see — and revoke —
 * the credentials that still work, and a revoked row answers nothing there.
 * An expired token stays listed, its `expiresAt` saying why it no longer
 * works. No token or hash crosses this boundary. `rowid` breaks a
 * same-millisecond tie in insertion order, which `created_at` alone does
 * not promise.
 */
export function listDeviceTokens(db: Db, userId: number): DeviceInfo[] {
  const rows = db
    .prepare(
      `select id, label, created_at, expires_at
         from device_token
        where user_id = ? and revoked_at is null
        order by created_at asc, rowid asc`,
    )
    .all(userId) as Array<{
    id: string
    label: string
    created_at: number
    expires_at: number
  }>

  return rows.map(toDeviceInfo)
}

/** The list, under the short name as well. */
export const list = listDeviceTokens

/**
 * Revoke one of the owner's tokens. Idempotent by construction: a token that
 * is already revoked, or was never the owner's, changes nothing and the
 * caller still answers `204` — the outcome the client needs ("this device no
 * longer gets in") is the same either way. The first revocation time stands,
 * so a replay cannot move it.
 */
export function revokeDeviceToken(db: Db, userId: number, id: string, now = Date.now()): boolean {
  const result = db
    .prepare(
      `update device_token set revoked_at = ?
        where id = ? and user_id = ? and revoked_at is null`,
    )
    .run(now, id, userId)

  return result.changes > 0
}

/** The revoke, under the short name as well. */
export const revoke = revokeDeviceToken
