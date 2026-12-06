/**
 * The desktop shell, end to end: a real server, the built binary, and one
 * window on a real display.
 *
 * This is not Playwright, and cannot be: the app is a native WebKitGTK window
 * running the vendored engine, so there is no page to drive from here. What it
 * proves is the part the browser suite cannot — that the binary starts, reads
 * `LIBRARY_URL`, opens a window titled after the origin, and that the window
 * really fetched the client from the server. `/api/auth/me` is the signal: only
 * the app's JavaScript asks for it, so seeing it means the shell ran.
 *
 * A runner with no display skips: a check that cannot start a window says
 * nothing about whether one would open.
 *
 *   npm run desktop:assets && cargo build --manifest-path src-tauri/Cargo.toml
 *   npm run desktop:smoke
 *   DESKTOP_BIN=src-tauri/target/release/library-desktop npm run desktop:smoke
 */
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { upsertOwner } from '../server/auth/service.ts'
import { openDatabase } from '../server/db.ts'

const root = resolve(import.meta.dirname, '..')
const work = join(root, '.tmp/desktop')

const owner = 'desktop-smoke'
const password = 'desktop-smoke-password'
const port = Number(process.env.DESKTOP_SMOKE_PORT ?? 8791)
const origin = `http://127.0.0.1:${port}`
const binary = process.env.DESKTOP_BIN ?? join(root, 'src-tauri/target/debug/library-desktop')
const timeoutMs = 60_000

const serverLog: string[] = []
const appLog: string[] = []

function note(message: string): void {
  console.log(`desktop: ${message}`)
}

function wait(ms: number): Promise<void> {
  return new Promise((done) => setTimeout(done, ms))
}

async function until(what: string, check: () => boolean): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (check()) return
    await wait(200)
  }
  throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`)
}

function seed(): void {
  rmSync(work, { recursive: true, force: true })
  for (const dir of ['xdg/config', 'xdg/data', 'xdg/cache']) {
    mkdirSync(join(work, dir), { recursive: true })
  }

  const db = openDatabase(join(work, 'library.db'))
  upsertOwner(db, owner, password)
  db.close()
}

function startServer(): ChildProcess {
  const server = spawn('npm', ['run', 'start'], {
    cwd: root,
    env: {
      ...process.env,
      HOST: '127.0.0.1',
      PORT: String(port),
      DATA_DIR: work,
      DATABASE_PATH: join(work, 'library.db'),
      WEB_ROOT: join(root, 'dist'),
      COOKIE_SECURE: 'false',
      TRUST_PROXY: 'false',
      LOG_LEVEL: 'info',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const collect = (chunk: Buffer) => serverLog.push(chunk.toString('utf8'))
  server.stdout?.on('data', collect)
  server.stderr?.on('data', collect)
  return server
}

function startApp(): ChildProcess {
  const app = spawn(binary, [], {
    cwd: root,
    env: {
      ...process.env,
      LIBRARY_URL: origin,
      /* its own profile: the run must not touch the owner's saved address,
         session, worker cache or WebKit data */
      XDG_CONFIG_HOME: join(work, 'xdg/config'),
      XDG_DATA_HOME: join(work, 'xdg/data'),
      XDG_CACHE_HOME: join(work, 'xdg/cache'),
      /* software rendering: a runner with llvmpipe has no working dmabuf */
      WEBKIT_DISABLE_DMABUF_RENDERER: process.env.WEBKIT_DISABLE_DMABUF_RENDERER ?? '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const collect = (chunk: Buffer) => appLog.push(chunk.toString('utf8'))
  app.stdout?.on('data', collect)
  app.stderr?.on('data', collect)
  return app
}

/** Whether the X tools are here at all, so a missing package reads as a skip. */
function hasXwininfo(): boolean {
  try {
    execFileSync('xwininfo', ['-version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function alive(child: ChildProcess | null | undefined): boolean {
  return Boolean(child && child.exitCode === null && child.signalCode === null)
}

/** Titles of the windows the X server knows, or an empty list. */
function windowTitles(): string[] {
  try {
    const tree = execFileSync('xwininfo', ['-root', '-tree'], { encoding: 'utf8' })
    return tree
      .split('\n')
      .map((line) => {
        const start = line.indexOf('"')
        const end = line.lastIndexOf('"')
        return start >= 0 && end > start ? line.slice(start + 1, end) : ''
      })
  } catch {
    return []
  }
}

async function stop(child: ChildProcess | null): Promise<void> {
  if (!alive(child)) return
  child?.kill('SIGTERM')
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!alive(child)) return
    await wait(100)
  }
  child?.kill('SIGKILL')
  await wait(100)
}

async function main(): Promise<void> {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    note('skipped: no display, so no window could open')
    return
  }
  if (!hasXwininfo()) {
    note('skipped: xwininfo is missing (install x11-utils to read the window titles)')
    return
  }
  if (!existsSync(join(root, 'dist/index.html'))) {
    throw new Error('no dist/ to serve. Run `npm run build` first.')
  }
  if (!existsSync(binary)) {
    throw new Error(
      `no desktop binary at ${binary}. Build it first: npm run desktop:assets && cargo build --manifest-path src-tauri/Cargo.toml`,
    )
  }

  seed()
  note(`library seeded in ${work} for ${owner}@${origin}`)

  let server: ChildProcess | null = null
  let app: ChildProcess | null = null

  try {
    server = startServer()
    await until('the API to listen', () => serverLog.join('').includes('Server listening'))

    app = startApp()
    await until('the window to fetch the client', () => {
      if (!alive(app)) throw new Error(`the app exited with ${app?.exitCode}:\n${appLog.join('')}`)
      const log = serverLog.join('')
      return log.includes('"url":"/"') && log.includes('"/api/auth/me"')
    })
    note('the window loaded the client and asked it who it is')

    await until('a window titled after the origin', () =>
      windowTitles().some((title) => title.includes('Library') && title.includes('127.0.0.1')),
    )
    note('the window title carries the origin')

    note('ok')
  } finally {
    await stop(app)
    await stop(server)
  }
}

main().catch((error: unknown) => {
  console.error(`desktop: FAILED — ${error instanceof Error ? error.message : String(error)}`)
  if (serverLog.length) console.error(`\nserver log:\n${serverLog.join('')}`)
  if (appLog.length) console.error(`\napp log:\n${appLog.join('')}`)
  process.exitCode = 1
})
