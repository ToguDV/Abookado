import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { FastifyInstance } from 'fastify'
import { buildApp } from './app.ts'
import { loadConfig, type Config } from './config.ts'
import { openDatabase, type Db } from './db.ts'
import { upsertOwner } from './auth/service.ts'
import { hashToken } from './auth/session-store.ts'

const USERNAME = 'owner'
const PASSWORD = 'correct-horse-battery'

const dirs: string[] = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function setup(overrides: Partial<Config> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'library-auth-'))
  dirs.push(dir)
  const db = openDatabase(':memory:')
  const config = loadConfig({
    databasePath: ':memory:',
    dataDir: dir,
    cookieSecure: false,
    sessionTtlMs: 60_000,
    loginMaxFailures: 3,
    loginWindowMs: 60_000,
    ...overrides,
  })
  upsertOwner(db, USERNAME, PASSWORD)
  const app = buildApp({ db, config })
  return { app, db, config }
}

function cookieOf(response: { headers: Record<string, unknown> }, name = 'library_session') {
  const raw = response.headers['set-cookie']
  const value = Array.isArray(raw) ? raw[0] : raw
  assert.equal(typeof value, 'string', 'expected a set-cookie header')
  const pair = (value as string).split(';')[0]
  assert.ok(pair.startsWith(`${name}=`), `expected a ${name} cookie, got "${pair}"`)
  return pair
}

function tokenOf(response: { headers: Record<string, unknown> }) {
  return cookieOf(response).slice('library_session='.length)
}

function login(app: FastifyInstance, password = PASSWORD, username = USERNAME) {
  return app.inject({ method: 'POST', url: '/api/auth/login', payload: { username, password } })
}

function me(app: FastifyInstance, cookie?: string) {
  return app.inject({
    method: 'GET',
    url: '/api/auth/me',
    headers: cookie ? { cookie } : {},
  })
}

function sessionCount(db: Db) {
  return (db.prepare('select count(*) as count from session').get() as { count: number }).count
}

test('health responds without a session', async () => {
  const { app } = setup()
  const response = await app.inject({ method: 'GET', url: '/api/health' })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { ok: true })
  await app.close()
})

test('login sets an httpOnly, sameSite=lax cookie and stores only its hash', async () => {
  const { app, db, config } = setup()
  const response = await login(app)

  assert.equal(response.statusCode, 200)
  assert.equal(response.json().user.username, USERNAME)
  assert.ok(response.json().expiresAt > Date.now())

  const cookie = cookieOf(response)
  assert.match(cookie, /^library_session=[\w-]{43}/)
  const header = response.headers['set-cookie'] as string
  assert.match(header, /HttpOnly/)
  assert.match(header, /SameSite=Lax/)
  assert.match(header, /Path=\//)
  assert.match(header, /Max-Age=60/)
  assert.doesNotMatch(header, /Secure/)

  const token = tokenOf(response)
  const row = db.prepare('select token_hash from session').get() as { token_hash: string }
  assert.equal(row.token_hash, hashToken(token))
  assert.notEqual(row.token_hash, token)
  assert.equal(config.cookieName, 'library_session')
  await app.close()
})

test('login is case-insensitive on the username', async () => {
  const { app } = setup()
  const response = await login(app, PASSWORD, 'OWNER')
  assert.equal(response.statusCode, 200)
  await app.close()
})

test('a wrong password and an unknown user answer identically, without a cookie', async () => {
  const { app, db } = setup()

  const wrongPassword = await login(app, 'not-the-password')
  const unknownUser = await login(app, PASSWORD, 'nobody')

  for (const response of [wrongPassword, unknownUser]) {
    assert.equal(response.statusCode, 401)
    assert.deepEqual(response.json(), { error: 'invalid_credentials' })
    assert.equal(response.headers['set-cookie'], undefined)
  }
  assert.equal(sessionCount(db), 0)
  await app.close()
})

test('me rejects no cookie and a forged token, accepts a real one', async () => {
  const { app } = setup()

  assert.equal((await me(app)).statusCode, 401)
  assert.equal((await me(app, 'library_session=forged')).statusCode, 401)

  const loginResponse = await login(app)
  const response = await me(app, cookieOf(loginResponse))

  assert.equal(response.statusCode, 200)
  assert.equal(response.json().user.username, USERNAME)
  await app.close()
})

test('logout destroys the session and clears the cookie', async () => {
  const { app, db } = setup()
  const cookie = cookieOf(await login(app))

  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/logout',
    headers: { cookie },
  })

  assert.equal(response.statusCode, 204)
  assert.match(response.headers['set-cookie'] as string, /Max-Age=0/)
  assert.equal(sessionCount(db), 0)
  assert.equal((await me(app, cookie)).statusCode, 401)
  await app.close()
})

test('an expired session is rejected and removed', async () => {
  const { app, db } = setup()
  const cookie = cookieOf(await login(app))

  db.prepare('update session set expires_at = ?').run(Date.now() - 1)

  assert.equal((await me(app, cookie)).statusCode, 401)
  assert.equal(sessionCount(db), 0)
  await app.close()
})

test('too many failures answer 429 with retry-after, and success resets the counter', async () => {
  const { app } = setup({ loginMaxFailures: 3 })

  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.equal((await login(app, 'wrong')).statusCode, 401)
  }

  const blocked = await login(app, 'wrong')
  assert.equal(blocked.statusCode, 429)
  assert.equal(blocked.json().error, 'too_many_attempts')
  assert.ok(Number(blocked.headers['retry-after']) > 0)
  assert.equal((await login(app)).statusCode, 429)

  const fresh = setup({ loginMaxFailures: 3 })
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await login(fresh.app, 'wrong')
  }
  assert.equal((await login(fresh.app)).statusCode, 200)

  for (let attempt = 0; attempt < 2; attempt += 1) {
    assert.equal((await login(fresh.app, 'wrong')).statusCode, 401)
  }
  assert.equal((await login(fresh.app)).statusCode, 200)

  await fresh.app.close()
  await app.close()
})

test('malformed bodies are rejected as invalid_request', async () => {
  const { app } = setup()

  const missingPassword = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USERNAME },
  })
  const extraField = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USERNAME, password: PASSWORD, admin: true },
  })

  assert.equal(missingPassword.statusCode, 400)
  assert.deepEqual(missingPassword.json(), { error: 'invalid_request' })
  assert.equal(extraField.statusCode, 400)
  await app.close()
})

test('the cookie is Secure when configured for production', async () => {
  const { app } = setup({ cookieSecure: true })
  const response = await login(app)

  assert.match(response.headers['set-cookie'] as string, /Secure/)
  await app.close()
})

test('rotating the credential revokes every existing session', async () => {
  const { app, db } = setup()
  const cookie = cookieOf(await login(app))
  assert.equal(sessionCount(db), 1)

  upsertOwner(db, USERNAME, 'a-brand-new-long-password')

  assert.equal(sessionCount(db), 0)
  assert.equal((await me(app, cookie)).statusCode, 401)
  assert.equal((await login(app, PASSWORD)).statusCode, 401)
  assert.equal((await login(app, 'a-brand-new-long-password')).statusCode, 200)
  await app.close()
})

test('auth responses are not cacheable', async () => {
  const { app } = setup()
  const response = await login(app)
  assert.equal(response.headers['cache-control'], 'no-store')
  assert.equal(response.headers['x-content-type-options'], 'nosniff')
  await app.close()
})
