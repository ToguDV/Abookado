#!/usr/bin/env node
/**
 * Creates or replaces the single owner credential.
 *
 *   npm run auth:create                 # first credential
 *   npm run auth:create -- --reset      # rotate the password, revoke sessions
 *   npm run auth:create -- --username owner --reset
 *
 * The password is never echoed, never logged and never passed as an argument.
 */
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { loadConfig } from '../config.ts'
import { openDatabase } from '../db.ts'
import { upsertOwner } from '../auth/service.ts'

const MIN_PASSWORD_LENGTH = 10
/* the login route (server/auth/routes.ts) rejects bodies outside these bounds:
 * a credential stored longer than them could never sign in */
const MAX_USERNAME_LENGTH = 64
const MAX_PASSWORD_LENGTH = 256
const MAX_ATTEMPTS = 3

function parseArgs(argv: string[]) {
  const args = { username: '', reset: false, help: false }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (arg === '--reset') args.reset = true
    else if (arg === '--help' || arg === '-h') args.help = true
    else if (arg === '--username') args.username = argv[++index] ?? ''
    else if (arg.startsWith('--username=')) args.username = arg.slice('--username='.length)
    else throw new Error(`unknown argument: ${arg}`)
  }

  return args
}

async function main() {
  const args = parseArgs(process.argv.slice(2))

  if (args.help) {
    console.log('usage: npm run auth:create -- [--username <name>] [--reset]')
    console.log('')
    console.log('prompts for the username and the password; the password is typed blind')
    console.log('(nothing is shown while typing) and must be repeated to confirm it.')
    return
  }

  const config = loadConfig()
  const db = openDatabase(config.databasePath)
  const existing = db.prepare('select username from user where id = 1').get() as
    | { username: string }
    | undefined

  if (existing && !args.reset) {
    console.error(`✖ A credential for "${existing.username}" already exists.`)
    console.error('')
    console.error('  To replace it — this signs out every session — run:')
    console.error('    npm run auth:create -- --reset')
    console.error('')
    console.error(`  The database is ${config.databasePath}.`)
    process.exitCode = 1
    db.close()
    return
  }

  const interactive = Boolean(process.stdin.isTTY)
  const rl = interactive
    ? createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    : null
  const muted = rl as unknown as { _writeToOutput?: (chunk: string) => void } | null

  if (rl) {
    rl.on('SIGINT', () => {
      process.stdout.write('\n')
      console.error('✖ Cancelled. Nothing was changed.')
      process.exit(130)
    })
  }

  /* no TTY (a pipe or a here-string): the answers are already on stdin */
  const piped = rl ? null : readFileSync(0, 'utf8').split(/\r?\n/)
  let pipedCursor = 0

  function askPiped(prompt: string): string {
    process.stdout.write(prompt)
    const answer = piped?.[pipedCursor]
    pipedCursor += 1

    if (answer === undefined || answer === '') {
      process.stdout.write('\n')
      throw new Error(
        'stdin ended before the answer was complete; pipe the username and password as lines',
      )
    }

    process.stdout.write('\n')
    return answer.trim()
  }

  function askVisible(prompt: string): Promise<string> {
    if (!rl) return Promise.resolve(askPiped(prompt))
    return new Promise((resolve) => rl.question(prompt, (answer) => resolve(answer.trim())))
  }

  /**
   * The prompt is written before muting readline, otherwise the line is blank
   * and the person has no idea what to type. Nothing they type is echoed.
   */
  async function askHidden(prompt: string): Promise<string> {
    if (!rl || !muted) return askPiped(prompt)

    process.stdout.write(prompt)
    const write = muted._writeToOutput
    muted._writeToOutput = () => {}

    try {
      return await new Promise<string>((resolve) => rl.question('', resolve))
    } finally {
      muted._writeToOutput = write
      process.stdout.write('\n')
    }
  }

  if (interactive) {
    console.log('')
    console.log('Create the single library credential.')
    console.log('The password is typed blind: nothing appears while you type, and')
    console.log(`Enter submits it. It must be at least ${MIN_PASSWORD_LENGTH} characters.`)
    console.log('')
  } else {
    console.log('Reading the credential from stdin (confirmation is skipped).')
  }

  try {
    const username = (args.username || (await askVisible('Username: '))).trim()
    if (!username) throw new Error('the username cannot be empty')
    if (username.length > MAX_USERNAME_LENGTH) {
      throw new Error(`the username cannot be longer than ${MAX_USERNAME_LENGTH} characters`)
    }

    let password = ''

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      password = await askHidden(
        interactive ? 'Password (hidden): ' : 'Password (from stdin): ',
      )

      if (password.length < MIN_PASSWORD_LENGTH) {
        console.error(
          `✖ Too short: ${password.length} character(s). At least ${MIN_PASSWORD_LENGTH} are required.`,
        )
        if (attempt === MAX_ATTEMPTS) throw new Error('no valid password was entered')
        continue
      }

      if (password.length > MAX_PASSWORD_LENGTH) {
        console.error(
          `✖ Too long: ${password.length} character(s). At most ${MAX_PASSWORD_LENGTH} are allowed.`,
        )
        if (attempt === MAX_ATTEMPTS) throw new Error('no valid password was entered')
        continue
      }

      if (!interactive) break

      const confirmation = await askHidden('Repeat the same password (hidden): ')
      if (confirmation === password) break

      console.error('✖ The passwords do not match. Try again.')
      if (attempt === MAX_ATTEMPTS) throw new Error('the passwords did not match')
    }

    const sessions = db.prepare('select count(*) as count from session').get() as { count: number }
    let created: boolean
    try {
      created = upsertOwner(db, username, password).created
    } catch (error) {
      /* the rotation is one transaction, so a failure means the previous
       * credential still works: say that, rather than name a step that did or
       * did not land and send the owner back to an unchanged library */
      throw new Error(
        `${error instanceof Error ? error.message : String(error)} — nothing was changed: ` +
          'the credential and its sessions are untouched',
      )
    }

    console.log('')
    console.log(`✔ ${created ? 'Created' : 'Replaced'} the credential for "${username}".`)
    console.log(`  Only the scrypt hash is stored, in ${config.databasePath}.`)
    if (sessions.count > 0) {
      console.log(`  Revoked ${sessions.count} open session(s).`)
    }
    /* the app answers `/`, not `/app/` (ADR-0027), and the same CLI runs inside
       the container where `npm run dev` means nothing */
    console.log('  Next: start the app, then sign in at /')
  } finally {
    rl?.close()
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
