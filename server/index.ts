import { buildApp } from './app.ts'
import { loadConfig } from './config.ts'
import { closeDatabase, openDatabase } from './db.ts'

const config = loadConfig()
const db = openDatabase(config.databasePath)
const app = buildApp({ db, config, logger: { level: process.env.LOG_LEVEL ?? 'info' } })

const owner = db.prepare('select username from user where id = 1').get() as
  | { username: string }
  | undefined

if (!owner) {
  app.log.warn('no owner credential yet — run `npm run auth:create` before signing in')
}

async function shutdown(signal: string) {
  app.log.info({ signal }, 'shutting down')
  await app.close()
  /* folding the log back in makes a stopped container a complete copy: the
   * documented snapshot is taken with nothing writing (ADR-0074) */
  closeDatabase(db)
  process.exit(0)
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))

try {
  await app.listen({ port: config.port, host: config.host })
  if (owner) app.log.info({ username: owner.username }, 'owner credential loaded')
} catch (error) {
  app.log.error(error)
  process.exit(1)
}
