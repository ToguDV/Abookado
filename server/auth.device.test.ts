import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import type { FastifyInstance } from 'fastify'
import type { DeviceListResponse, DeviceTokenResponse } from '../shared/auth.ts'
import { buildApp } from './app.ts'
import { loadConfig, type Config } from './config.ts'
import { openDatabase, type Db } from './db.ts'
import { upsertOwner } from './auth/service.ts'
import { hashToken } from './auth/session-store.ts'

const USERNAME = 'owner'
const PASSWORD = 'correct-horse-battery'
const DAY = 24 * 60 * 60 * 1000
const HOUR = 60 * 60 * 1000

const dirs: string[] = []
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function setup(overrides: Partial<Config> = {}, clock = { now: Date.UTC(2026, 5, 1) }) {
  const dir = mkdtempSync(join(tmpdir(), 'library-device-'))
  dirs.push(dir)
  const db = openDatabase(':memory:')
  const config = loadConfig({
    databasePath: ':memory:',
    dataDir: dir,
    cookieSecure: false,
    sessionTtlMs: 60_000,
    loginMaxFailures: 3,
    loginWindowMs: 60_000,
    /* one day, so the expiry assertions read as calendar moves on the clock */
    deviceTokenTtlMs: DAY,
    ...overrides,
  })
  upsertOwner(db, USERNAME, PASSWORD, clock.now)
  const app = buildApp({ db, config, now: () => clock.now })
  return { app, db, config, clock }
}

function createDevice(
  app: FastifyInstance,
  payload: Record<string, unknown> = { username: USERNAME, password: PASSWORD },
  remoteAddress?: string,
) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/device',
    payload,
    ...(remoteAddress ? { remoteAddress } : {}),
  })
}

async function mint(app: FastifyInstance, label?: string) {
  const response = await createDevice(
    app,
    label === undefined
      ? { username: USERNAME, password: PASSWORD }
      : { username: USERNAME, password: PASSWORD, label },
  )
  assert.equal(response.statusCode, 201, response.body)
  return response.json() as DeviceTokenResponse
}

function login(app: FastifyInstance, password = PASSWORD, remoteAddress?: string) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/login',
    payload: { username: USERNAME, password },
    ...(remoteAddress ? { remoteAddress } : {}),
  })
}

function cookieOf(response: { headers: Record<string, unknown> }) {
  const raw = response.headers['set-cookie']
  const value = Array.isArray(raw) ? raw[0] : raw
  assert.equal(typeof value, 'string', 'expected a set-cookie header')
  return (value as string).split(';')[0]
}

function bearer(token: string) {
  return { authorization: `Bearer ${token}` }
}

function me(app: FastifyInstance, headers: Record<string, string> = {}) {
  return app.inject({ method: 'GET', url: '/api/auth/me', headers })
}

function deviceRow(db: Db, id: string) {
  return db
    .prepare(
      `select id, user_id, token_hash, label, created_at, last_used_at, expires_at, revoked_at
         from device_token where id = ?`,
    )
    .get(id) as
    | {
        id: string
        user_id: number
        token_hash: string
        label: string
        created_at: number
        last_used_at: number | null
        expires_at: number
        revoked_at: number | null
      }
    | undefined
}

function deviceCount(db: Db) {
  return (db.prepare('select count(*) as count from device_token').get() as { count: number })
    .count
}

test('minting issues an ldt_ token once, stores only its hash, and sets no cookie', async () => {
  const { app, db, clock } = setup()
  const response = await createDevice(app, {
    username: USERNAME,
    password: PASSWORD,
    label: 'phone',
  })

  assert.equal(response.statusCode, 201)
  assert.equal(response.headers['set-cookie'], undefined, 'a device mint is not a web sign-in')

  const body = response.json() as DeviceTokenResponse
  /* "ldt_" plus 32 random bytes in base64url, which is 43 characters */
  assert.match(body.token, /^ldt_[A-Za-z0-9_-]{43}$/)
  assert.deepEqual(body.device, {
    id: body.device.id,
    label: 'phone',
    createdAt: clock.now,
    expiresAt: clock.now + DAY,
  })
  assert.match(body.device.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)

  /* the database holds the token's hash and nothing that replays as the token */
  const row = deviceRow(db, body.device.id)
  assert.ok(row)
  assert.equal(row.token_hash, hashToken(body.token))
  assert.notEqual(row.token_hash, body.token)
  assert.equal(Object.values(row).includes(body.token), false)
  assert.equal(row.user_id, 1)
  assert.equal(row.last_used_at, null)
  assert.equal(row.revoked_at, null)

  /* nor does minting open a web session beside the device token */
  assert.equal(
    (db.prepare('select count(*) as count from session').get() as { count: number }).count,
    0,
  )

  await app.close()
})

test('the label defaults to "device" and is validated like the other fields', async () => {
  const { app, db } = setup()

  const minted = await mint(app)
  assert.equal(minted.device.label, 'device')

  for (const payload of [
    { username: USERNAME, password: PASSWORD, label: '' },
    { username: USERNAME, password: PASSWORD, label: 'x'.repeat(65) },
    { username: USERNAME, password: PASSWORD, label: 'phone', admin: true },
    { username: USERNAME },
    { password: PASSWORD },
  ]) {
    const response = await createDevice(app, payload)
    assert.equal(response.statusCode, 400, JSON.stringify(payload))
    assert.deepEqual(response.json(), { error: 'invalid_request' })
  }

  assert.equal(deviceCount(db), 1, 'only the valid mint was stored')

  /* a 64-character label is the longest one admitted */
  const longest = await mint(app, 'x'.repeat(64))
  assert.equal(longest.device.label.length, 64)

  await app.close()
})

test('a wrong password and an unknown user answer like login, without minting', async () => {
  const { app, db } = setup()

  for (const payload of [
    { username: USERNAME, password: 'not-the-password' },
    { username: 'nobody', password: PASSWORD },
  ]) {
    const response = await createDevice(app, payload)
    assert.equal(response.statusCode, 401)
    assert.deepEqual(response.json(), { error: 'invalid_credentials' })
    assert.equal(response.headers['set-cookie'], undefined)
  }
  assert.equal(deviceCount(db), 0)

  await app.close()
})

test('me and the catalogue accept the bearer, and me reports the token expiry', async () => {
  const { app } = setup()
  const { token, device } = await mint(app, 'phone')

  const response = await me(app, bearer(token))
  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), {
    user: { username: USERNAME },
    expiresAt: device.expiresAt,
  })

  const books = await app.inject({ method: 'GET', url: '/api/books', headers: bearer(token) })
  assert.equal(books.statusCode, 200)

  await app.close()
})

test('a bearer present is authoritative: an invalid one never falls back to the cookie', async () => {
  const { app } = setup()
  const { token } = await mint(app, 'phone')
  const cookie = cookieOf(await login(app))

  /* the case the guard exists for: a stale phone token beside a live web
   * session must answer 401, not quietly succeed as the browser */
  assert.equal((await me(app, { cookie, authorization: 'Bearer ldt_forged' })).statusCode, 401)
  assert.equal((await me(app, { cookie, authorization: 'Bearer garbage' })).statusCode, 401)
  assert.equal((await me(app, { cookie, authorization: 'Basic abc' })).statusCode, 401)
  assert.equal((await me(app, { cookie, authorization: 'Bearer' })).statusCode, 401)

  /* and the mirror image: a live bearer is honoured whatever the cookie says */
  const withLiveBearer = await me(app, {
    cookie: 'library_session=forged',
    authorization: `Bearer ${token}`,
  })
  assert.equal(withLiveBearer.statusCode, 200)

  /* no Authorization header at all: the cookie path, renewal included, is untouched */
  assert.equal((await me(app, { cookie })).statusCode, 200)
  assert.equal((await me(app)).statusCode, 401)
  assert.equal((await me(app, bearer('ldt_forged'))).statusCode, 401)

  await app.close()
})

test('listing shows the live devices oldest first, without any credential material', async () => {
  const { app, clock } = setup()
  const first = await mint(app, 'phone')
  clock.now += 1000
  const second = await mint(app, 'tablet')
  const cookie = cookieOf(await login(app))

  for (const headers of [{ cookie }, bearer(first.token)]) {
    const response = await app.inject({ method: 'GET', url: '/api/auth/devices', headers })
    assert.equal(response.statusCode, 200)
    const body = response.json() as DeviceListResponse
    assert.deepEqual(
      body.devices.map((device) => device.label),
      ['phone', 'tablet'],
      'ordered by created_at, whichever credential asked',
    )
    assert.deepEqual(body.devices, [first.device, second.device])
    for (const device of body.devices) {
      assert.deepEqual(Object.keys(device).sort(), ['createdAt', 'expiresAt', 'id', 'label'])
      assert.equal('token' in device, false)
      assert.equal('tokenHash' in device, false)
      assert.equal('token_hash' in device, false)
    }
  }

  assert.equal(
    (await app.inject({ method: 'GET', url: '/api/auth/devices' })).statusCode,
    401,
    'the list is not public',
  )

  await app.close()
})

test('revoking kills the token at once and repeating the delete stays 204', async () => {
  const { app, db, clock } = setup()
  const { token, device } = await mint(app, 'phone')
  const cookie = cookieOf(await login(app))

  assert.equal((await me(app, bearer(token))).statusCode, 200)

  const revoked = await app.inject({
    method: 'DELETE',
    url: `/api/auth/devices/${device.id}`,
    headers: { cookie },
  })
  assert.equal(revoked.statusCode, 204)
  assert.equal(deviceRow(db, device.id)?.revoked_at, clock.now)
  assert.equal((await me(app, bearer(token))).statusCode, 401, 'a revoked token is dead')

  /* idempotent: the same delete, and a delete for an id that never existed */
  for (const id of [device.id, randomUUID()]) {
    const again = await app.inject({
      method: 'DELETE',
      url: `/api/auth/devices/${id}`,
      headers: { cookie },
    })
    assert.equal(again.statusCode, 204)
  }
  assert.equal(deviceRow(db, device.id)?.revoked_at, clock.now, 'the first revocation time stands')

  /* a revoked device leaves the active list, and unauthenticated deletes refuse */
  const listed = await app.inject({ method: 'GET', url: '/api/auth/devices', headers: { cookie } })
  assert.deepEqual((listed.json() as DeviceListResponse).devices, [])
  assert.equal(
    (await app.inject({ method: 'DELETE', url: `/api/auth/devices/${device.id}` })).statusCode,
    401,
  )

  await app.close()
})

test('a device may revoke itself with its own bearer', async () => {
  const { app } = setup()
  const { token, device } = await mint(app, 'phone')

  const response = await app.inject({
    method: 'DELETE',
    url: `/api/auth/devices/${device.id}`,
    headers: bearer(token),
  })
  assert.equal(response.statusCode, 204)
  assert.equal((await me(app, bearer(token))).statusCode, 401)

  await app.close()
})

test('an expired token is refused, and last_used_at moves at most once an hour', async () => {
  const { app, db, clock } = setup()
  const { token, device } = await mint(app, 'phone')
  const startedAt = clock.now

  assert.equal((await me(app, bearer(token))).statusCode, 200)
  assert.equal(deviceRow(db, device.id)?.last_used_at, startedAt, 'the first use stamps it')

  clock.now += 30 * 60 * 1000
  assert.equal((await me(app, bearer(token))).statusCode, 200)
  assert.equal(
    deviceRow(db, device.id)?.last_used_at,
    startedAt,
    'inside the hour the lookup stays a read',
  )

  clock.now += HOUR
  assert.equal((await me(app, bearer(token))).statusCode, 200)
  assert.equal(deviceRow(db, device.id)?.last_used_at, startedAt + 90 * 60 * 1000)

  /* past the minted expiry the token is simply gone, cookie or not */
  clock.now = device.expiresAt
  assert.equal((await me(app, bearer(token))).statusCode, 401)
  clock.now = device.expiresAt + DAY
  assert.equal((await me(app, bearer(token))).statusCode, 401)

  await app.close()
})

test("rotating the owner's credential revokes every device token with the sessions", async () => {
  const { app, db, clock } = setup()
  const { token, device } = await mint(app, 'phone')
  const other = await mint(app, 'tablet')
  const cookie = cookieOf(await login(app))
  assert.equal((await me(app, bearer(token))).statusCode, 200)

  upsertOwner(db, USERNAME, 'a-brand-new-long-password', clock.now)

  for (const minted of [token, other.token]) {
    assert.equal((await me(app, bearer(minted))).statusCode, 401)
  }
  assert.equal((await me(app, { cookie })).statusCode, 401, 'the web session died with it')
  assert.ok(deviceRow(db, device.id)?.revoked_at !== null)
  assert.ok(deviceRow(db, other.device.id)?.revoked_at !== null)

  /* the new credential mints fresh devices, and the old password does not */
  assert.equal(
    (await createDevice(app, { username: USERNAME, password: PASSWORD })).statusCode,
    401,
  )
  const remintedResponse = await createDevice(app, {
    username: USERNAME,
    password: 'a-brand-new-long-password',
    label: 'phone',
  })
  assert.equal(remintedResponse.statusCode, 201)
  const reminted = remintedResponse.json() as DeviceTokenResponse
  assert.equal((await me(app, bearer(reminted.token))).statusCode, 200)

  await app.close()
})

test('a rotation that fails part-way leaves the password, the sessions and the tokens alone', async () => {
  const { app, db, clock } = setup()
  const { token, device } = await mint(app, 'phone')
  const cookie = cookieOf(await login(app))
  const before = db
    .prepare('select password_hash, updated_at from user where id = 1')
    .get() as { password_hash: string; updated_at: number }

  /* the container's SQLITE_BUSY on the second statement, made deterministic:
   * the password is written, then the session delete aborts the whole thing */
  db.exec(`
    create trigger refuse_session_revoke before delete on session
    begin select raise(abort, 'database is locked'); end;
  `)

  assert.throws(
    () => upsertOwner(db, USERNAME, 'a-brand-new-long-password', clock.now),
    /database is locked/,
  )

  assert.deepEqual(
    db.prepare('select password_hash, updated_at from user where id = 1').get(),
    before,
    'the password write was rolled back with the rest',
  )
  assert.equal(
    (await me(app, { cookie })).statusCode,
    200,
    'the session is still the owner\'s',
  )
  assert.equal((await me(app, bearer(token))).statusCode, 200, 'the device token still works')
  assert.equal(deviceRow(db, device.id)?.revoked_at, null)
  assert.equal((await login(app, 'a-brand-new-long-password')).statusCode, 401)

  /* once the write can finish, the rotation revokes both credentials again */
  db.exec('drop trigger refuse_session_revoke')
  upsertOwner(db, USERNAME, 'a-brand-new-long-password', clock.now)

  assert.equal(
    (db.prepare('select count(*) as count from session').get() as { count: number }).count,
    0,
  )
  assert.ok(deviceRow(db, device.id)?.revoked_at !== null)
  assert.equal((await me(app, { cookie })).statusCode, 401)
  assert.equal((await me(app, bearer(token))).statusCode, 401)

  await app.close()
})

test('device minting spends the same per-address throttle budget as login', async () => {
  const { app } = setup()

  /* three failures at the device door spend the address's whole budget */
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await createDevice(app, { username: USERNAME, password: 'wrong' })
    assert.equal(response.statusCode, 401)
  }

  const blockedDevice = await createDevice(app)
  assert.equal(blockedDevice.statusCode, 429)
  assert.equal(blockedDevice.json().error, 'too_many_attempts')
  assert.ok(Number(blockedDevice.headers['retry-after']) > 0)

  /* and the spent budget is the login budget too: one throttle, per address */
  assert.equal((await login(app)).statusCode, 429)

  /* failures the other way round block minting just the same */
  const fresh = setup()
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await login(fresh.app, 'wrong')
  }
  assert.equal((await createDevice(fresh.app)).statusCode, 429)
  await fresh.app.close()

  await app.close()
})

test('the configured TTL is ninety days when DEVICE_TOKEN_DAYS is left alone', async () => {
  /* no device override at all: the env-facing default is what minting sees */
  const dir = mkdtempSync(join(tmpdir(), 'library-device-'))
  dirs.push(dir)
  const clock = { now: Date.UTC(2026, 5, 1) }
  const db = openDatabase(':memory:')
  const config = loadConfig({
    databasePath: ':memory:',
    dataDir: dir,
    cookieSecure: false,
    sessionTtlMs: 60_000,
  })
  upsertOwner(db, USERNAME, PASSWORD, clock.now)
  const app = buildApp({ db, config, now: () => clock.now })

  assert.equal(config.deviceTokenDays, 90)
  assert.equal(config.deviceTokenTtlMs, 90 * DAY)

  const { device } = await mint(app, 'phone')
  assert.equal(device.expiresAt - device.createdAt, 90 * DAY)

  await app.close()
})
