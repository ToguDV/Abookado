/**
 * The navigation guard covers subframes too.
 *
 * ADR-0050 says a navigation policy runs for subframe loads as well as the main
 * frame, and the shell keeps a page from putting another origin inside the
 * library window. Electron's `will-navigate` only fires for the main frame;
 * subframe navigation needs `will-frame-navigate`. This suite starts two plain
 * loopback servers, serves a page from the first that embeds a cross-origin
 * `<iframe>` pointed at the second, launches the bundled app at the first, and
 * asserts the second server received no request at all.
 *
 * A runner with no display skips, like `e2e/desktop.ts`: a check that cannot
 * start a window says nothing about whether one would open.
 *
 *   npm run desktop:bundle
 *   node scripts/desktop-smoke.mjs e2e/desktop-frame.ts
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const work = join(root, '.tmp/desktop-frame')
const timeoutMs = 45_000
const bundle = join(root, 'dist-electron/main.cjs')

const appLog: string[] = []

function note(message: string): void {
  console.log(`frame: ${message}`)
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

function electronBinary(): string {
  const override = process.env.DESKTOP_BIN
  if (override) return resolve(root, override)

  const name = join(root, 'node_modules/electron/path.txt')
  if (!existsSync(name)) {
    throw new Error(
      `no Electron binary: ${name} is missing. Run \`node node_modules/electron/install.js\`.`,
    )
  }
  return join(root, 'node_modules/electron/dist', readFileSync(name, 'utf8').trim())
}

function alive(child: ChildProcess | null | undefined): boolean {
  return Boolean(child && child.exitCode === null && child.signalCode === null)
}

function listen(server: Server): Promise<number> {
  return new Promise((resolvePort, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      if (address !== null && typeof address === 'object') resolvePort(address.port)
      else reject(new Error('the server has no port'))
    })
  })
}

function close(server: Server): Promise<void> {
  return new Promise((done) => server.close(() => done()))
}

function startApp(binary: string, target: string, bin: string): ChildProcess {
  const args = ['.']
  if (process.getuid?.() === 0) args.push('--no-sandbox')

  const app = spawn(binary, args, {
    cwd: root,
    detached: true,
    env: {
      ...process.env,
      LIBRARY_URL: target,
      /* the refused iframe is offered to the system browser; a stub first on
         PATH keeps that handoff from opening the owner's real browser */
      PATH: `${bin}:${process.env.PATH ?? ''}`,
      XDG_CONFIG_HOME: join(work, 'xdg/config'),
      XDG_DATA_HOME: join(work, 'xdg/data'),
      XDG_CACHE_HOME: join(work, 'xdg/cache'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })

  const collect = (chunk: Buffer) => appLog.push(chunk.toString('utf8'))
  app.stdout?.on('data', collect)
  app.stderr?.on('data', collect)
  return app
}

function signal(child: ChildProcess, sent: NodeJS.Signals | number): boolean {
  try {
    process.kill(-(child.pid as number), sent)
    return true
  } catch {
    return false
  }
}

async function stop(child: ChildProcess | null): Promise<void> {
  if (child?.pid === undefined) return

  signal(child, 'SIGTERM')
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (!signal(child, 0)) return
    await wait(100)
  }
  signal(child, 'SIGKILL')
  await wait(100)
}

async function main(): Promise<void> {
  if (!process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    note('skipped: no display, so no window could open')
    return
  }
  if (!existsSync(bundle)) {
    throw new Error(
      `no shell bundle at ${bundle}. Build it first: npm run desktop:bundle`,
    )
  }

  const binary = electronBinary()
  if (!existsSync(binary)) {
    throw new Error(
      `no Electron binary at ${binary}. The package is installed but its runtime is not: run \`node node_modules/electron/install.js\` once.`,
    )
  }

  rmSync(work, { recursive: true, force: true })
  for (const dir of ['xdg/config', 'xdg/data', 'xdg/cache', 'bin']) {
    mkdirSync(join(work, dir), { recursive: true })
  }
  const bin = join(work, 'bin')
  writeFileSync(join(bin, 'xdg-open'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })

  const frameHits: string[] = []
  const frame = createServer((request, response) => {
    frameHits.push(request.url ?? '')
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end('<!doctype html><p>frame</p>')
  })
  const framePort = await listen(frame)

  let settled = false
  const mainServer = createServer((request, response) => {
    if (request.url === '/settled') {
      settled = true
      response.writeHead(204)
      response.end()
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(
      `<!doctype html><iframe src="http://127.0.0.1:${framePort}/"></iframe>` +
        /* wait long enough for an unguarded iframe to fetch its document, then
           tell the suite the attempt has had its chance */
        '<script>setTimeout(() => fetch("/settled").catch(() => {}), 1500)</script>',
    )
  })
  const mainPort = await listen(mainServer)
  const target = `http://127.0.0.1:${mainPort}`

  let app: ChildProcess | null = null
  try {
    app = startApp(binary, target, bin)
    await until('the library page to settle', () => {
      if (!alive(app)) throw new Error(`the app exited with ${app?.exitCode}:\n${appLog.join('')}`)
      return settled
    })
    await wait(200)

    if (frameHits.length !== 0) {
      throw new Error(
        `a cross-origin subframe loaded inside the library window: ${frameHits.length} request(s) reached http://127.0.0.1:${framePort} (${frameHits.join(', ')})`,
      )
    }
    note('a cross-origin iframe was refused before it reached its origin')
    note('ok')
  } finally {
    await stop(app)
    await close(frame)
    await close(mainServer)
  }
}

main().catch((error: unknown) => {
  console.error(`frame: FAILED — ${error instanceof Error ? error.message : String(error)}`)
  if (appLog.length) console.error(`\napp log:\n${appLog.join('')}`)
  process.exitCode = 1
})
