#!/usr/bin/env node
/*
 * `npm run desktop:dev` — one command, the whole loop.
 *
 * The shell needs three things to be useful in development: Vite for the
 * client (hot reload), the API on 8787 (Vite proxies `/api` to it), and
 * `tauri dev` for the window. Started by hand they are three terminals and a
 * remembered order; here they are one command that starts them in the right
 * order, waits for the API to answer, points the window at Vite, and takes the
 * whole tree down when the window closes.
 *
 * Two conveniences that are not shortcuts:
 *
 * - **An existing `npm run dev` is reused**, not killed, when it answers like
 *   this app (Vite on 5173 and `/api/health` saying `{ ok: true }`). A
 *   developer who already has one running should not get a second.
 * - **`LIBRARY_URL` wins.** With it set, no dev server is started at all: the
 *   point of that variable is to open a different server, and the shell's own
 *   screen is embedded in the binary either way.
 *
 * The sign-in form is not part of this loop either: `DEV_LOGIN` in `.env` is
 * read here only to say whether it is on. Vite is what injects it, and the
 * client signs in with it — see `vite.config.ts` and `app/lib/session.tsx`.
 */
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const root = resolve(import.meta.dirname, '..')

/* the same file the API reads, so one `.env` configures both */
try {
  process.loadEnvFile(resolve(root, '.env'))
} catch {
  /* no `.env` is a valid checkout: the defaults are the API's own */
}
const devCandidates = ['http://127.0.0.1:5173', 'http://localhost:5173']
const readyTimeoutMs = 90_000

let dev = null

function run(command, args, options = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { cwd: root, stdio: 'inherit', ...options })
    child.on('error', fail)
    child.on('exit', (code) => (code === 0 ? done() : fail(new Error(`${command} exited ${code}`))))
  })
}

/** Starts the Vite + API pair in its own process group, so it can be stopped whole. */
function startDev() {
  const child = spawn('npm', ['run', 'dev'], { cwd: root, stdio: 'inherit', detached: true })
  child.unref()
  dev = child
  return child
}

function stopDev() {
  if (!dev || dev.exitCode !== null) return
  try {
    /* the group, not the wrapper: `npm run dev` is concurrently, which is two
       more processes, and a signal to the parent leaves them holding the ports */
    process.kill(-dev.pid, 'SIGTERM')
  } catch {
    /* already gone */
  }
}

async function answers(url) {
  try {
    const response = await fetch(new URL('/api/health', url), { signal: AbortSignal.timeout(1500) })
    if (!response.ok) return false
    const body = await response.json()
    return body?.ok === true
  } catch {
    return false
  }
}

async function findRunning() {
  for (const candidate of devCandidates) {
    if (await answers(candidate)) return candidate
  }
  return null
}

async function waitForDev() {
  const deadline = Date.now() + readyTimeoutMs
  while (Date.now() < deadline) {
    const found = await findRunning()
    if (found) return found
    if (dev?.exitCode) throw new Error(`npm run dev exited ${dev.exitCode} before answering`)
    await sleep(300)
  }
  throw new Error(`nothing answered /api/health on 5173 within ${readyTimeoutMs / 1000}s`)
}

async function main() {
  /* the window's own screen is embedded in the binary at compile time */
  console.log('desktop: building the shell screen')
  await run('npm', ['run', 'desktop:assets'])

  if (process.env.DEV_LOGIN?.trim()) {
    console.log('desktop: DEV_LOGIN is set, so the app signs itself in')
  }

  let address = process.env.LIBRARY_URL?.trim() || null
  if (address) {
    console.log(`desktop: using LIBRARY_URL=${address} (no dev server started)`)
  } else {
    address = await findRunning()
    if (address) {
      console.log(`desktop: reusing the dev server already running at ${address}`)
    } else {
      console.log('desktop: starting vite + api')
      startDev()
      address = await waitForDev()
      console.log(`desktop: dev server ready at ${address}`)
    }
  }

  const tauri = resolve(root, 'node_modules/.bin/tauri')
  const child = spawn(tauri, ['dev'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, LIBRARY_URL: address },
  })

  const shutdown = (signal) => {
    stopDev()
    if (child.exitCode === null) child.kill(signal)
  }
  process.on('SIGINT', () => shutdown('SIGINT'))
  process.on('SIGTERM', () => shutdown('SIGTERM'))

  child.on('exit', (code) => {
    stopDev()
    process.exit(code ?? 0)
  })
}

main().catch((error) => {
  console.error(`desktop: ${error instanceof Error ? error.message : String(error)}`)
  stopDev()
  process.exit(1)
})
