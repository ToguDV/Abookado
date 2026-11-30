/**
 * A fresh library for every smoke run: the owner credential exists, the shelf
 * is empty. Run before the API starts (see `playwright.config.ts`), so the
 * suite never sees a book a previous run left behind.
 *
 * It writes to `smoke.dataDir` only. The path is a constant, not an environment
 * variable, so a stray `DATA_DIR` cannot point this script at the real library.
 */
import { mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { upsertOwner } from '../server/auth/service.ts'
import { openDatabase } from '../server/db.ts'
import { smoke } from './env'

const root = resolve(import.meta.dirname, '..', smoke.dataDir)

rmSync(root, { recursive: true, force: true })
mkdirSync(root, { recursive: true })

const db = openDatabase(join(root, 'library.db'))
upsertOwner(db, smoke.user, smoke.password)
db.close()

console.log(`smoke: seeded "${smoke.user}" in ${root}`)
