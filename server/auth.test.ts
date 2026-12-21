import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { FastifyInstance } from 'fastify'
import { buildApp } from './app.ts'
import { loadConfig, type Config } from './config.ts'
import { openDatabase, type Db } from './db.ts'
import { upsertOwner } from './auth/service.ts'
import { hashToken } from './auth/session-store.ts'
import { LoginThrottle, clientAddress } from './auth/throttle.ts'
import { buildEpub } from './test/fixtures.ts'

const USERNAME = 'owner'
const PASSWORD = 'correct-horse-battery'

/** A real wait, for the one assertion that needs a probe to come due. */
async function wait(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

const dirs: string[] = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function setup(overrides: Partial<Config> = {}, clock?: { now: number }) {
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
  const app = buildApp({ db, config, now: clock ? () => clock.now : undefined })
  return { app, db, config }
}

/** A real database file, so two boots can read the same rows. */
function openFileDatabase(dir: string) {
  const databasePath = join(dir, 'library.db')
  const db = openDatabase(databasePath)
  upsertOwner(db, USERNAME, PASSWORD)
  return { db, databasePath }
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

function loginFrom(app: FastifyInstance, remoteAddress: string, password = PASSWORD) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USERNAME, password },
    remoteAddress,
  })
}

/** An EPUB through the real import, so a book exists to stream. */
function upload(app: FastifyInstance, cookie: string, data: Buffer) {
  const boundary = '----library-auth-boundary'
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="book.epub"\r\n` +
      `Content-Type: application/epub+zip\r\n\r\n`,
  )
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`)

  return app.inject({
    method: 'POST',
    url: '/api/books',
    headers: { cookie, 'content-type': `multipart/form-data; boundary=${boundary}` },
    payload: Buffer.concat([head, data, tail]),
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

test('a spent budget answers 429 with retry-after, admits a probe, and success resets it', async () => {
  /* three failures per three seconds: a probe is due every second (window /
     limit, with a one-second floor), short enough to wait for in a test and the
     same rule as production's ninety seconds */
  const { app } = setup({ loginMaxFailures: 3, loginWindowMs: 3000 })

  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.equal((await login(app, 'wrong')).statusCode, 401)
  }

  const blocked = await login(app, 'wrong')
  assert.equal(blocked.statusCode, 429)
  assert.equal(blocked.json().error, 'too_many_attempts')
  assert.ok(Number(blocked.headers['retry-after']) > 0)
  assert.equal((await login(app)).statusCode, 429, 'the probe is not due yet')

  /* the door is not shut for the window: the next probe reaches the check, and
     the right password is what opens it (ADR-0048) */
  await wait(1100)
  assert.equal((await login(app)).statusCode, 200, 'the owner is never locked out')

  /* the success cleared the row, so the budget starts over */
  assert.equal((await login(app, 'wrong')).statusCode, 401)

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

/* ------------------------------------------------- sliding sessions ---- */

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

/** The shipped shape: seven days of life, one renewal per day at most. */
function sliding(clock: { now: number }) {
  return setup({ sessionTtlMs: 7 * DAY, sessionRenewMs: DAY }, clock)
}

/**
 * The whole renewed `Set-Cookie`, not two of its flags: a renewal that dropped
 * `Path` or `SameSite` would silently widen or narrow the cookie login set.
 */
function assertRenewedCookie(response: { headers: Record<string, unknown> }, cookie: string) {
  assert.equal(
    response.headers['set-cookie'],
    `${cookie}; Max-Age=604800; Path=/; HttpOnly; SameSite=Lax`,
  )
}

function sessionRow(db: Db, cookie: string) {
  return db
    .prepare('select expires_at, renewed_at from session where token_hash = ?')
    .get(hashToken(cookie.slice('library_session='.length))) as
    | { expires_at: number; renewed_at: number | null }
    | undefined
}

test('a session used inside the renewal budget outlives its seven days', async () => {
  const clock = { now: Date.UTC(2026, 5, 1) }
  const { app, db } = sliding(clock)

  const activeCookie = cookieOf(await login(app))
  const idleCookie = cookieOf(await login(app))
  assert.equal(sessionRow(db, activeCookie)?.expires_at, clock.now + 7 * DAY)

  /* day two: a request renews the row and re-sends the cookie it belongs to */
  clock.now += 2 * DAY
  const renewed = await me(app, activeCookie)
  assert.equal(renewed.statusCode, 200)
  assert.equal(cookieOf(renewed), activeCookie, 'the renewal re-sends the same token')
  assertRenewedCookie(renewed, activeCookie)
  assert.equal(sessionRow(db, activeCookie)?.expires_at, clock.now + 7 * DAY)
  assert.equal(sessionRow(db, activeCookie)?.renewed_at, clock.now)

  /* day eight is past the original seven-day expiry, and the used session is
   * still signed in; the one nobody touched is gone */
  clock.now += 6 * DAY
  const stillHere = await me(app, activeCookie)
  assert.equal(stillHere.statusCode, 200)
  assert.equal(stillHere.json().user.username, USERNAME)
  assert.ok(stillHere.json().expiresAt > clock.now)

  assert.equal((await me(app, idleCookie)).statusCode, 401)
  assert.equal(sessionRow(db, idleCookie), undefined, 'the idle row was removed')

  await app.close()
})

test('a renewal happens at most once a day, on any protected route', async () => {
  const clock = { now: Date.UTC(2026, 5, 1) }
  const { app, db } = sliding(clock)
  const cookie = cookieOf(await login(app))

  /* two days idle: the first request that comes back renews */
  clock.now += 2 * DAY
  const first = await app.inject({ method: 'GET', url: '/api/books', headers: { cookie } })
  assert.equal(first.statusCode, 200)
  assert.match(first.headers['set-cookie'] as string, /Max-Age=604800/)

  const renewedAt = clock.now
  const expiresAt = clock.now + 7 * DAY

  /* an hour later, still the same day's budget: a read, no write, no cookie */
  clock.now += HOUR
  const second = await me(app, cookie)
  assert.equal(second.statusCode, 200)
  assert.equal(second.headers['set-cookie'], undefined, 'no renewal inside the budget')
  assert.deepEqual(sessionRow(db, cookie), { expires_at: expiresAt, renewed_at: renewedAt })

  const third = await app.inject({ method: 'GET', url: '/api/books', headers: { cookie } })
  assert.equal(third.statusCode, 200)
  assert.equal(third.headers['set-cookie'], undefined)

  /* the next day the budget is back */
  clock.now += DAY
  const fourth = await me(app, cookie)
  assert.equal(fourth.statusCode, 200)
  assert.match(fourth.headers['set-cookie'] as string, /Max-Age=604800/)
  assert.equal(sessionRow(db, cookie)?.renewed_at, clock.now)

  await app.close()
})

test('a renewal rides a streamed range response, cookie and all', async () => {
  const clock = { now: Date.UTC(2026, 5, 1) }
  const { app, db } = sliding(clock)
  const cookie = cookieOf(await login(app))

  const epub = buildEpub({ title: 'Streamed Book' })
  const uploaded = await upload(app, cookie, epub)
  assert.equal(uploaded.statusCode, 201)
  const id = uploaded.json().book.id

  /* past the budget, and the first protected call of the day is a 206 */
  clock.now += 2 * DAY
  const file = await app.inject({
    method: 'GET',
    url: `/api/books/${id}/file`,
    headers: { cookie, range: 'bytes=0-9' },
  })

  assert.equal(file.statusCode, 206)
  assert.equal(file.headers['content-range'], `bytes 0-9/${epub.length}`)
  assertRenewedCookie(file, cookie)
  assert.equal(sessionRow(db, cookie)?.renewed_at, clock.now, 'the row moved, not only the header')

  await app.close()
})

/* -------------------------------------------- throttle across a boot ---- */

test('ten failures per address survive a restart and keep answering 429', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'library-auth-'))
  dirs.push(dir)
  const clock = { now: Date.UTC(2026, 5, 1) }
  const config = loadConfig({
    databasePath: join(dir, 'library.db'),
    dataDir: dir,
    cookieSecure: false,
    sessionTtlMs: 7 * DAY,
    sessionRenewMs: DAY,
    loginMaxFailures: 3,
    loginWindowMs: 15 * 60_000,
  })

  const before = openFileDatabase(dir)
  const first = buildApp({ db: before.db, config, now: () => clock.now })

  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.equal((await login(first, 'wrong')).statusCode, 401)
  }
  const blocked = await login(first, 'wrong')
  assert.equal(blocked.statusCode, 429)
  assert.ok(Number(blocked.headers['retry-after']) > 0)

  /* a restart: nothing in memory, the same database file */
  await first.close()
  before.db.close()

  const restarted = openDatabase(before.databasePath)
  const second = buildApp({ db: restarted, config, now: () => clock.now })

  const stillBlocked = await login(second, 'wrong')
  assert.equal(stillBlocked.statusCode, 429)
  assert.equal(stillBlocked.json().error, 'too_many_attempts')
  assert.ok(Number(stillBlocked.headers['retry-after']) > 0, 'Retry-After survives the boot')
  assert.equal((await login(second)).statusCode, 429, 'the probe is not due yet')

  const rows = restarted.prepare('select key, count from login_failure').all() as {
    key: string
    count: number
  }[]
  assert.equal(rows.length, 1)
  assert.equal(rows[0].count, 3)

  /* a spent budget admits one probe every window / limit, which is what keeps a
     burst of failures from locking the owner out of their own library — and the
     probe is what a wrong password still cannot get past (ADR-0048) */
  clock.now += Math.ceil((15 * 60_000) / 3)
  assert.equal((await login(second, 'wrong')).statusCode, 401, 'the probe reaches the check')
  assert.equal((await login(second)).statusCode, 429, 'and the next one is not due yet')
  clock.now += Math.ceil((15 * 60_000) / 3)
  assert.equal((await login(second)).statusCode, 200, 'the right password gets in')
  assert.equal(
    (restarted.prepare('select count(*) as count from login_failure').get() as { count: number })
      .count,
    0,
    'a successful probe clears the row',
  )

  /* once the window is over the address may try again */
  clock.now += 16 * 60_000
  assert.equal((await login(second)).statusCode, 200)

  await second.close()
  restarted.close()
})

test('an expired failure row is pruned instead of kept forever', async () => {
  const clock = { now: Date.UTC(2026, 5, 1) }
  const { app, db } = setup({ loginMaxFailures: 3, loginWindowMs: 15 * 60_000 }, clock)

  assert.equal((await loginFrom(app, '10.0.0.1', 'wrong')).statusCode, 401)
  assert.equal((await loginFrom(app, '10.0.0.1', 'wrong')).statusCode, 401)
  assert.equal((await loginFrom(app, '10.0.0.1', 'wrong')).statusCode, 401)

  clock.now += 16 * 60_000

  /* a new failure prunes the window that has already closed */
  assert.equal((await loginFrom(app, '10.0.0.2', 'wrong')).statusCode, 401)

  const keys = (db.prepare('select key from login_failure order by key').all() as { key: string }[]).map(
    (row) => row.key,
  )
  assert.deepEqual(keys, ['10.0.0.2'])

  await app.close()
})

/** Every key the failure table holds, ordered, so a sweep is visible. */
function failureKeys(db: Db) {
  return (db.prepare('select key from login_failure order by key').all() as { key: string }[]).map(
    (row) => row.key,
  )
}

test('a window that closes while nobody is guessing goes on the next attempt', async () => {
  const clock = { now: Date.UTC(2026, 5, 1) }
  const { app, db } = setup({ loginMaxFailures: 3, loginWindowMs: 15 * 60_000 }, clock)

  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.equal((await loginFrom(app, '10.0.0.1', 'wrong')).statusCode, 401)
  }
  assert.deepEqual(failureKeys(db), ['10.0.0.1'])

  /* the window closes with nobody guessing; the row must not wait for the
   * next failure, so the owner's own sign-in from another address sweeps it */
  clock.now += 16 * 60_000
  assert.equal((await loginFrom(app, '10.0.0.9')).statusCode, 200)
  assert.deepEqual(failureKeys(db), [])

  await app.close()
})

/**
 * The cap is proved on the class, not through the route: a login attempt costs
 * one scrypt verification, so a distributed burst of a thousand addresses over
 * HTTP is a slow test of the same two statements.
 */
test('a distributed burst stays under the row cap, dropping the soonest to expire', () => {
  const clock = { now: Date.UTC(2026, 5, 1) }
  const db = openDatabase(':memory:')
  const throttle = new LoginThrottle(db, {
    limit: 3,
    windowMs: 15 * 60_000,
    now: () => clock.now,
    maxRows: 20,
  })

  /* the route's order: admit (the read path, where the sweep lives) then fail */
  for (let attempt = 0; attempt < 50; attempt += 1) {
    clock.now += 1000
    const key = `10.0.0.${attempt}`
    assert.equal(throttle.admit(key).admitted, true)
    throttle.fail(key)
  }

  const keys = failureKeys(db)
  /* the sweep rides the read path, so one cap's worth of writes can land
   * before it fires: the bound is twice the cap, never the attack's size */
  assert.ok(keys.length <= 40, `the table holds ${keys.length} rows, over twice the cap`)
  assert.ok(keys.includes('10.0.0.49'), 'the newest failure is kept')
  assert.ok(!keys.includes('10.0.0.0'), 'the soonest to expire is the one dropped')

  db.close()
})

/* ------------------------------------- the address the throttle counts ---- */

/** A login through the one proxy: the leftmost entry is the client's own. */
function loginThroughProxy(app: FastifyInstance, sent: string, password = PASSWORD) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USERNAME, password },
    remoteAddress: '172.18.0.2',
    headers: { 'x-forwarded-for': `${sent}, 203.0.113.9` },
  })
}

test('the throttle counts the address the proxy appended, not the one the client sent', async () => {
  const { app, db } = setup({ trustProxy: true, loginMaxFailures: 3, loginWindowMs: 60_000 })

  for (const sent of ['10.0.0.1', '10.0.0.2', '10.0.0.3']) {
    assert.equal((await loginThroughProxy(app, sent, 'wrong')).statusCode, 401)
  }

  /* the client rotates its own entry; the proxy still appended the peer it saw */
  const blocked = await loginThroughProxy(app, '10.0.0.4', 'wrong')
  assert.equal(blocked.statusCode, 429, 'a rotated header does not buy another guess')
  assert.ok(Number(blocked.headers['retry-after']) > 0)
  assert.deepEqual(failureKeys(db), ['203.0.113.9'], 'one budget, keyed on the proxy peer')

  await app.close()
})

test('without a trusted proxy the counted address is the socket, header or not', async () => {
  const { app, db } = setup({ trustProxy: false, loginMaxFailures: 3, loginWindowMs: 60_000 })

  for (let attempt = 0; attempt < 3; attempt += 1) {
    assert.equal((await loginFrom(app, '192.0.2.7', 'wrong')).statusCode, 401)
  }

  const blocked = await app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USERNAME, password: 'wrong' },
    remoteAddress: '192.0.2.7',
    headers: { 'x-forwarded-for': '10.0.0.1, 203.0.113.9' },
  })

  assert.equal(blocked.statusCode, 429)
  assert.deepEqual(failureKeys(db), ['192.0.2.7'], 'no proxy means the header is not believed')

  await app.close()
})

test('clientAddress takes the last forwarded entry, unwrapping a bracketed IPv6 and a port', () => {
  const request = (ip: string, forwarded?: string | string[]) => ({
    ip,
    headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
  })

  assert.equal(clientAddress(request('172.18.0.2'), true), '172.18.0.2')
  assert.equal(clientAddress(request('172.18.0.2', '10.0.0.1, 203.0.113.9'), true), '203.0.113.9')
  assert.equal(clientAddress(request('172.18.0.2', '10.0.0.1,203.0.113.9'), true), '203.0.113.9')
  assert.equal(clientAddress(request('172.18.0.2', '10.0.0.1, 203.0.113.9 '), true), '203.0.113.9')
  assert.equal(clientAddress(request('172.18.0.2', '203.0.113.9:443'), true), '203.0.113.9')
  assert.equal(clientAddress(request('172.18.0.2', '[2001:db8::1]:443'), true), '2001:db8::1')
  assert.equal(clientAddress(request('172.18.0.2', '[2001:db8::1]'), true), '2001:db8::1')
  assert.equal(clientAddress(request('172.18.0.2', '2001:db8::1'), true), '2001:db8::1')
  assert.equal(clientAddress(request('172.18.0.2', ['10.0.0.1', '203.0.113.9']), true), '203.0.113.9')
  assert.equal(clientAddress(request('172.18.0.2', ''), true), '172.18.0.2')
  /* no proxy: the socket address is the only thing that cannot be forged */
  assert.equal(clientAddress(request('192.0.2.7', '10.0.0.1, 203.0.113.9'), false), '192.0.2.7')
})

test('no server comment repeats the JSON-only CSRF claim ADR-0092 retired', () => {
  const source = readFileSync(join(process.cwd(), 'server/app.ts'), 'utf8')
  assert.doesNotMatch(
    source,
    /JSON only: no browser form can post it cross-site without a preflight/,
  )
})

test('a failed lookup costs one scrypt call, even on the first unknown username', () => {
  const script = `
import crypto from 'node:crypto';
import { syncBuiltinESMExports } from 'node:module';
(async () => {
  const original = crypto.scryptSync;
  let calls = 0;
  crypto.scryptSync = (...args) => {
    calls += 1;
    return original(...args);
  };
  syncBuiltinESMExports();
  const { openDatabase } = await import('./server/db.ts');
  const { upsertOwner, verifyOwner } = await import('./server/auth/service.ts');
  const db = openDatabase(':memory:');
  upsertOwner(db, 'owner', 'correct-horse-battery');
  calls = 0;
  verifyOwner(db, 'owner', 'wrong-password');
  const existingWrongPassword = calls;
  calls = 0;
  verifyOwner(db, 'nobody', 'wrong-password');
  const firstUnknownUsername = calls;
  calls = 0;
  verifyOwner(db, 'nobody', 'wrong-password');
  const secondUnknownUsername = calls;
  console.log(JSON.stringify({ existingWrongPassword, firstUnknownUsername, secondUnknownUsername }));
})();
`
  const child = spawnSync(join(process.cwd(), 'node_modules/.bin/tsx'), ['-e', script], {
    encoding: 'utf8',
    cwd: process.cwd(),
  })
  assert.equal(child.status, 0, child.stderr)
  const lines = child.stdout.trim().split('\n')
  const calls = JSON.parse(lines[lines.length - 1]) as {
    existingWrongPassword: number
    firstUnknownUsername: number
    secondUnknownUsername: number
  }
  assert.deepEqual(calls, {
    existingWrongPassword: 1,
    firstUnknownUsername: 1,
    secondUnknownUsername: 1,
  })
})
