import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

/* the repository root, one level above server/ */
const projectRoot = resolve(import.meta.dirname, '..')

const envFile = resolve(projectRoot, '.env')
if (existsSync(envFile)) process.loadEnvFile(envFile)

export type Config = {
  host: string
  port: number
  databasePath: string
  /** Root for uploaded files: `books/` and `covers/` live under it. */
  dataDir: string
  /**
   * Where the built client lives (`dist/`, `npm run build`). The API serves it
   * at `/` and `/components`; a checkout that never built one answers `/api`
   * only, which is the development default (Vite owns the client there).
   */
  webRoot: string
  maxUploadBytes: number
  /** A cover is a picture, not a book: its own ceiling, enforced per request. */
  maxCoverBytes: number
  /**
   * Session lifetime, counted from the last renewal. A session slides, but on a
   * budget: `sessionRenewMs` is how long it must go untouched before a request
   * extends it, so an ordinary request stays one indexed read (ADR-0041).
   */
  sessionTtlMs: number
  /** Minimum gap between two renewals of the same session. */
  sessionRenewMs: number
  cookieName: string
  cookieSecure: boolean
  trustProxy: boolean
  loginMaxFailures: number
  loginWindowMs: number
  isProduction: boolean
}

function positiveInt(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${name} must be a positive integer, got "${raw}"`)
  }
  return value
}

function flag(name: string, fallback: boolean): boolean {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  if (['1', 'true', 'yes'].includes(raw.toLowerCase())) return true
  if (['0', 'false', 'no'].includes(raw.toLowerCase())) return false
  throw new Error(`${name} must be true/false, got "${raw}"`)
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  const isProduction = process.env.NODE_ENV === 'production'

  return {
    host: process.env.HOST ?? '127.0.0.1',
    port: positiveInt('PORT', 8787),
    databasePath: resolve(projectRoot, process.env.DATABASE_PATH ?? 'data/library.db'),
    dataDir: resolve(projectRoot, process.env.DATA_DIR ?? 'data'),
    webRoot: resolve(projectRoot, process.env.WEB_ROOT ?? 'dist'),
    maxUploadBytes: positiveInt('MAX_UPLOAD_MB', 200) * 1024 * 1024,
    maxCoverBytes: positiveInt('MAX_COVER_MB', 8) * 1024 * 1024,
    sessionTtlMs: positiveInt('SESSION_TTL_HOURS', 24 * 7) * 60 * 60 * 1000,
    sessionRenewMs: positiveInt('SESSION_RENEW_HOURS', 24) * 60 * 60 * 1000,
    cookieName: 'library_session',
    cookieSecure: flag('COOKIE_SECURE', isProduction),
    trustProxy: flag('TRUST_PROXY', isProduction),
    loginMaxFailures: positiveInt('LOGIN_MAX_FAILURES', 10),
    loginWindowMs: positiveInt('LOGIN_WINDOW_MINUTES', 15) * 60 * 1000,
    isProduction,
    ...overrides,
  }
}
