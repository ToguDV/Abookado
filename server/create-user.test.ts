import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { openDatabase } from './db.ts'
import { verifyPassword } from './auth/password.ts'

/**
 * The CLI is the only way to create the credential, and its stdout is the only
 * documentation a person gets while running it. These tests drive it through
 * stdin (no TTY) and assert the prompts, the errors and the effect on the DB.
 */
const TSX = join(process.cwd(), 'node_modules/.bin/tsx')
const dirs: string[] = []

after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
})

function runCli(args: string[], input: string, existingDir?: string) {
  const dir = existingDir ?? mkdtempSync(join(tmpdir(), 'library-cli-'))
  if (!dirs.includes(dir)) dirs.push(dir)

  const result = spawnSync(TSX, ['server/scripts/create-user.ts', ...args], {
    encoding: 'utf8',
    input,
    env: { ...process.env, DATABASE_PATH: join(dir, 'library.db'), DATA_DIR: dir, NODE_ENV: '' },
  })

  return { ...result, dir, database: join(dir, 'library.db') }
}

function ownerRow(database: string) {
  const db = openDatabase(database)
  try {
    return db.prepare('select username, password_hash from user where id = 1').get() as
      | { username: string; password_hash: string }
      | undefined
  } finally {
    db.close()
  }
}

test('names every prompt and reports success (non-interactive)', () => {
  const { status, stdout, stderr, database } = runCli(
    ['--username', 'owner'],
    'correct-horse-battery\n',
  )

  assert.equal(status, 0, stderr)
  assert.match(stdout, /Reading the credential from stdin \(confirmation is skipped\)/)
  assert.match(stdout, /Password \(from stdin\):/)
  assert.match(stdout, /Created the credential for "owner"/)
  /* the app answers `/`, and the same CLI runs in the container where a dev
     server is not a thing: the signpost names the path, not the command */
  assert.match(stdout, /sign in at \//)
  assert.ok(existsSync(database))

  const owner = ownerRow(database)
  assert.equal(owner?.username, 'owner')
  assert.match(owner?.password_hash ?? '', /^scrypt\$/)
  assert.ok(verifyPassword('correct-horse-battery', owner?.password_hash ?? ''))
})

test('rejects a short password with an explicit message', () => {
  const { status, stdout, stderr, database } = runCli(['--username', 'owner'], 'short\n')

  assert.equal(status, 1)
  assert.match(stderr, /Too short: 5 character\(s\)\. At least 10 are required\./)
  assert.doesNotMatch(stdout, /Created the credential/)
  assert.equal(ownerRow(database), undefined)
})

test('rejects a username or password longer than the login route accepts', () => {
  const longUsername = runCli(['--username', 'a'.repeat(80)], 'correct-horse-battery\n')

  assert.equal(longUsername.status, 1)
  assert.match(longUsername.stderr, /username cannot be longer than 64 characters/)
  assert.equal(ownerRow(longUsername.database), undefined)

  const longPassword = runCli(['--username', 'owner'], `${'b'.repeat(300)}\n`)

  assert.equal(longPassword.status, 1)
  assert.match(longPassword.stderr, /Too long: 300 character\(s\)\. At most 256 are allowed\./)
  assert.equal(ownerRow(longPassword.database), undefined)
})

test('the rotation command README documents passes --reset through npm', () => {
  const readme = readFileSync(join(process.cwd(), 'README.md'), 'utf8')
  const documented = readme.match(/rotate the password with `([^`]+)`/)
  assert.ok(documented, 'README documents the rotation command')

  const [command, ...args] = documented[1].split(' ')
  assert.equal(command, 'npm')

  const first = runCli(['--username', 'owner'], 'correct-horse-battery\n')
  assert.equal(first.status, 0)

  const rotation = spawnSync(command, args, {
    encoding: 'utf8',
    input: 'owner\nanother-long-password\n',
    env: { ...process.env, DATABASE_PATH: first.database, DATA_DIR: first.dir, NODE_ENV: '' },
  })

  assert.equal(rotation.status, 0, rotation.stderr)
  assert.match(rotation.stdout, /Replaced the credential for "owner"/)
  assert.ok(verifyPassword('another-long-password', ownerRow(first.database)?.password_hash ?? ''))
})

test('refuses to overwrite and names the exact command to rotate', () => {
  const first = runCli(['--username', 'owner'], 'correct-horse-battery\n')
  assert.equal(first.status, 0)

  const second = runCli(['--username', 'owner'], 'another-long-password\n', first.dir)

  assert.equal(second.status, 1)
  assert.match(second.stderr, /A credential for "owner" already exists/)
  assert.match(second.stderr, /npm run auth:create -- --reset/)
  assert.ok(verifyPassword('correct-horse-battery', ownerRow(first.database)?.password_hash ?? ''))
})

test('--reset replaces the hash and revokes open sessions', () => {
  const first = runCli(['--username', 'owner'], 'correct-horse-battery\n')
  assert.equal(first.status, 0)

  const db = openDatabase(first.database)
  db.prepare(
    "insert into session (token_hash, user_id, created_at, expires_at) values ('t', 1, 1, 9999999999999)",
  ).run()
  db.close()

  const rotation = runCli(
    ['--username', 'owner', '--reset'],
    'another-long-password\n',
    first.dir,
  )
  assert.equal(rotation.status, 0, rotation.stderr)
  assert.match(rotation.stdout, /Replaced the credential for "owner"/)
  assert.match(rotation.stdout, /Revoked 1 open session\(s\)/)

  const owner = ownerRow(first.database)
  assert.ok(verifyPassword('another-long-password', owner?.password_hash ?? ''))
  assert.equal(verifyPassword('correct-horse-battery', owner?.password_hash ?? ''), false)

  const check = openDatabase(first.database)
  const sessions = check.prepare('select count(*) as count from session').get() as { count: number }
  check.close()
  assert.equal(sessions.count, 0)
})

test('--reset reports one outcome when the rotation cannot finish', () => {
  const first = runCli(['--username', 'owner'], 'correct-horse-battery\n')
  assert.equal(first.status, 0)

  const db = openDatabase(first.database)
  db.prepare(
    "insert into session (token_hash, user_id, created_at, expires_at) values ('t', 1, 1, 9999999999999)",
  ).run()
  /* the container's SQLITE_BUSY on the second statement of the rotation: the
   * trigger aborts it after the password was written */
  db.exec(`
    create trigger refuse_session_revoke before delete on session
    begin select raise(abort, 'database is locked'); end;
  `)
  db.close()

  const rotation = runCli(
    ['--username', 'owner', '--reset'],
    'another-long-password\n',
    first.dir,
  )

  assert.equal(rotation.status, 1)
  assert.match(rotation.stderr, /database is locked — nothing was changed/)
  assert.doesNotMatch(rotation.stdout, /Replaced the credential/)

  /* one transaction, reported as one outcome: the old credential and its
   * session are untouched, so the owner knows to try again rather than believe
   * the rotation half-happened */
  assert.ok(verifyPassword('correct-horse-battery', ownerRow(first.database)?.password_hash ?? ''))
  assert.equal(
    verifyPassword('another-long-password', ownerRow(first.database)?.password_hash ?? ''),
    false,
  )

  const check = openDatabase(first.database)
  const sessions = check.prepare('select count(*) as count from session').get() as { count: number }
  check.close()
  assert.equal(sessions.count, 1)
})
