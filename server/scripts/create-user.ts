#!/usr/bin/env node
/**
 * Creates or replaces the single owner credential.
 *
 *   npm run auth:create                 # first credential
 *   npm run auth:create --reset         # rotate the password, revoke sessions
 *   npm run auth:create -- --username owner --reset
 *
 * The password is never echoed, never logged and never passed as an argument.
 */
import { createInterface } from 'node:readline'
import { loadConfig } from '../config.ts'
import { openDatabase } from '../db.ts'
import { upsertOwner } from '../auth/service.ts'

const MIN_PASSWORD_LENGTH = 10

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
    return
  }

  const config = loadConfig()
  const db = openDatabase(config.databasePath)
  const existing = db.prepare('select username from user where id = 1').get() as
    | { username: string }
    | undefined

  if (existing && !args.reset) {
    console.error(
      `a credential for "${existing.username}" already exists; pass --reset to replace it`,
    )
    process.exitCode = 1
    return
  }

  const interactive = process.stdin.isTTY
  const rl = createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: interactive,
  })
  const muted = rl as unknown as { _writeToOutput?: (chunk: string) => void }

  function question(query: string): Promise<string> {
    return new Promise((resolve) => rl.question(query, resolve))
  }

  async function ask(prompt: string, hidden = false): Promise<string> {
    if (!hidden || !interactive) return (await question(prompt)).trim()

    const write = muted._writeToOutput
    muted._writeToOutput = () => {}
    const answer = await question(prompt)
    muted._writeToOutput = write
    process.stdout.write('\n')
    return answer
  }

  try {
    const username = (args.username || (await ask('Username: '))).trim()
    if (!username) throw new Error('the username cannot be empty')

    const password = await ask('Password: ', true)
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new Error(`the password needs at least ${MIN_PASSWORD_LENGTH} characters`)
    }

    if (interactive) {
      const confirmation = await ask('Repeat password: ', true)
      if (confirmation !== password) throw new Error('the passwords do not match')
    }

    const sessions = db.prepare('select count(*) as count from session').get() as { count: number }
    const { created } = upsertOwner(db, username, password)

    console.log(
      `${created ? 'created' : 'replaced'} the credential for "${username}" in ${config.databasePath}`,
    )
    if (sessions.count > 0) console.log(`revoked ${sessions.count} session(s)`)
  } finally {
    rl.close()
    db.close()
  }
}

main().catch((error: unknown) => {
  console.error(`✖ ${error instanceof Error ? error.message : String(error)}`)
  process.exitCode = 1
})
