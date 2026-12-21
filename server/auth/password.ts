import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'

/**
 * Password hashing for the single owner credential.
 *
 * scrypt from `node:crypto`: memory-hard, no native dependency, no key
 * material on disk beyond the hash. N=2^15 with r=8 needs 32 MiB per call,
 * which is fine for one login on a 2 GB box and uncomfortably expensive to
 * brute-force.
 *
 * Stored format: `scrypt$N$r$p$<salt base64url>$<key base64url>`
 */
const N = 1 << 15
const R = 8
const P = 1
const KEY_LENGTH = 32
const SALT_LENGTH = 16
const MAX_MEMORY = 64 * 1024 * 1024
const MAX_N = 1 << 20

export function hashPassword(password: string): string {
  const salt = randomBytes(SALT_LENGTH)
  const key = scryptSync(password.normalize('NFKC'), salt, KEY_LENGTH, {
    N,
    r: R,
    p: P,
    maxmem: MAX_MEMORY,
  })

  return ['scrypt', N, R, P, salt.toString('base64url'), key.toString('base64url')].join('$')
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split('$')
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false

  const n = Number(parts[1])
  const r = Number(parts[2])
  const p = Number(parts[3])
  if (!Number.isInteger(n) || !Number.isInteger(r) || !Number.isInteger(p)) return false
  if (n < 2 || n > MAX_N || (n & (n - 1)) !== 0 || r < 1 || r > 32 || p < 1 || p > 8) return false

  const salt = Buffer.from(parts[4], 'base64url')
  const expected = Buffer.from(parts[5], 'base64url')
  if (salt.length === 0 || expected.length === 0) return false

  const actual = scryptSync(password.normalize('NFKC'), salt, expected.length, {
    N: n,
    r,
    p,
    maxmem: MAX_MEMORY,
  })

  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/**
 * A real scrypt call for usernames that do not exist, so "wrong user" and
 * "wrong password" cost the same time. Computed once at module load so the
 * first unknown lookup costs one scrypt call, not two.
 */
const decoy = hashPassword(randomBytes(24).toString('hex'))
export function verifyDecoy(password: string): void {
  verifyPassword(password, decoy)
}
