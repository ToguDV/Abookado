/*
 * The two windows, and every policy that keeps them honest.
 *
 * The library window is a `BrowserWindow` on the owner's server, and it is
 * remote content in the strongest sense this shell can give it: **no preload at
 * all**, `contextIsolation` on, `nodeIntegration` off, the renderer sandboxed.
 * That is the port's replacement for the capability file the previous shell
 * needed (ADR-0051), and it says more: that shell refused a remote origin's IPC
 * because no capability named it, while here there is nothing on the other end
 * to call — the bridge `desktop/lib/bridge.ts` speaks to does not exist in that
 * window.
 * A page talked into calling something finds no `libraryDesktop`, and no
 * navigation policy bug becomes a command.
 *
 * Three rules make it a window rather than a browser tab that wandered in:
 *
 * - **The origin is the app, and it is asked for every time.** `allows()` reads
 *   the address in force from `main.ts` on each decision, never a copy captured
 *   when the window was built: the window is reused when the owner changes
 *   server, and a frozen address would veto the very navigation that change
 *   exists to perform.
 * - **Leaving the origin leaves the window.** A navigation elsewhere is refused
 *   here and handed to the system browser, so the reader stays where it is.
 *   `blob:`, `data:` and `about:` pass — that is how the engine is handed a
 *   chapter (ADR-0021) — and every other scheme is refused. A new window is the
 *   same rule with a `deny`.
 * - **A download is a download.** The server names the file in
 *   `Content-Disposition`, and that name is the *server's* choice of a path on
 *   this machine: only its last component is kept, so a `..` in it cannot walk
 *   out of the download directory.
 */
import {
  BrowserWindow,
  app,
  shell,
  type DownloadItem,
  type Session,
  type WebContents,
  type WebPreferences,
} from 'electron'
import { join } from 'node:path'
import { APP_HOST, APP_SCHEME, SETUP_URL } from './appProtocol.ts'
import type { Origin } from './config.ts'
import { ExternalHandoff, allows, file_name_for, unique } from './policy.ts'
import * as state from './state.ts'

const SETUP_TITLE = 'Library — Connect'
const SETUP_SIZE = { width: 760, height: 720, minWidth: 440, minHeight: 600 } as const

/* the reader's window at the size the Rust shell opened it, and small enough to
   still be usable on a laptop panel split in two */
const LIBRARY_SIZE = { width: 1180, height: 820, minWidth: 520, minHeight: 560 } as const

/**
 * The renderer's privileges, chosen once and shared by both windows.
 *
 * `devTools: !app.isPackaged` rather than `false`: a release has no business
 * opening an inspector on the owner's session, and a dev run has no other way
 * to see what the screen is doing. Nothing else differs between the two.
 *
 * There is deliberately **no `preload` key here**. The library window gets none
 * — that is the frontier, not an omission — and the setup window is the one
 * place that adds it, below, so "which window can talk to the shell" is a
 * single line to read rather than a rule to infer.
 */
const PRIVILEGES: WebPreferences = {
  contextIsolation: true,
  nodeIntegration: false,
  sandbox: true,
  webSecurity: true,
  spellcheck: false,
  devTools: !app.isPackaged,
}

let setup: BrowserWindow | null = null
let library: BrowserWindow | null = null

/**
 * Where the address in force is read from. `main.ts` owns it — an origin, the
 * file it came from and the override that may have refused — and hands this
 * module a reader at boot. The windows ask, on every decision, so there is one
 * copy of the answer and no way for the window to hold a stale one.
 */
let originOf: () => Origin | null = () => null

export function readOriginFrom(source: () => Origin | null): void {
  originOf = source
}

/** The origin in force right now, for the menu and for the navigation policy. */
export function currentOrigin(): Origin | null {
  return originOf()
}

/**
 * One handoff for both windows. The Rust shell kept a single "last opened"
 * record, and the rule it enforces — the same address twice inside three
 * seconds is one launch — only works if the record is shared: two copies would
 * let a page open the same tab once per window.
 */
const handoff = new ExternalHandoff((url) => {
  shell.openExternal(url).catch((error: unknown) => {
    console.error(`[library] could not hand ${url} to the system browser: ${describe(error)}`)
  })
})

/**
 * The first-run screen, and the one the menu opens to change the address.
 *
 * It loads `app://library/index.html` — a document from the read-only scheme in
 * `appProtocol.ts`, with its policy delivered as a response header — and it is
 * the only window that gets a preload, which is what makes it the only window
 * that can ask for an address at all.
 */
export function setupWindow(): BrowserWindow {
  const open = live(setup)
  if (open !== null) {
    open.show()
    open.focus()
    return open
  }

  const window = new BrowserWindow({
    title: SETUP_TITLE,
    ...SETUP_SIZE,
    center: true,
    webPreferences: { ...PRIVILEGES, preload: preloadPath() },
  })

  setup = window
  guard(window, sameApp)
  hardenSession(window.webContents.session)
  keepsZoom(window)
  window.on('closed', () => {
    setup = null
  })
  load(window, SETUP_URL)

  return window
}

/**
 * The reader's window: the owner's origin, as remote content.
 *
 * Called on boot and again when the owner connects to a different server, which
 * is why it both creates and navigates. A navigation here is `loadURL`, a
 * programmatic one: `will-navigate` is not emitted for it, so the policy cannot
 * refuse the address the shell itself just accepted.
 */
export function libraryWindow(origin: Origin): BrowserWindow {
  const open = live(library)
  if (open !== null) {
    open.setTitle(titleFor(origin))
    load(open, origin.href)
    open.show()
    open.focus()
    closeSetup()
    return open
  }

  /* the rectangle the owner left behind, or the size this app opens at */
  const saved = state.read()
  const window = new BrowserWindow({
    title: titleFor(origin),
    width: saved?.width ?? LIBRARY_SIZE.width,
    height: saved?.height ?? LIBRARY_SIZE.height,
    ...(saved === null ? {} : { x: saved.x, y: saved.y }),
    minWidth: LIBRARY_SIZE.minWidth,
    minHeight: LIBRARY_SIZE.minHeight,
    /* no `preload`, on purpose: see the header of this file */
    webPreferences: PRIVILEGES,
  })

  library = window
  /* the server's own `<title>` must not rename the app window: the title says
     which library this is, and the page is a guest in it */
  window.on('page-title-updated', (event) => {
    event.preventDefault()
  })
  guard(window, permitsLibrary)
  hardenSession(window.webContents.session)
  state.track(window)
  keepsZoom(window)
  if (saved?.maximized === true) window.maximize()
  window.on('closed', () => {
    library = null
  })
  load(window, origin.href)
  closeSetup()

  return window
}

/**
 * Closes the door behind a reader who has an address. It is the same call after
 * a connect and after a boot with a saved origin, so "the setup window is gone
 * once there is a library window" is one rule rather than two.
 */
export function closeSetup(): void {
  const open = live(setup)
  if (open !== null) open.close()
}

/** The reader's window if it exists, else the setup window. */
export function anyWindow(): BrowserWindow | null {
  return live(library) ?? live(setup)
}

/**
 * The window a menu item talks to: the focused one, else the reader, else the
 * setup screen. Same order as the Rust `window::target`, so a menu item pressed
 * while the door is up still zooms something rather than nothing.
 */
export function targetWindow(): BrowserWindow | null {
  return BrowserWindow.getFocusedWindow() ?? anyWindow()
}

/**
 * The setup window's contents, or `null` once it is gone — the answer `main.ts`
 * compares an IPC sender against. A `WebContents` id is the identity: it is
 * what Electron itself uses to name a renderer, and a comparison of objects
 * across the context bridge is not something to rely on.
 */
export function setupContents(): WebContents | null {
  const open = live(setup)
  return open === null ? null : open.webContents
}

/**
 * Brings the window that already exists back, for a second launch.
 *
 * A second `library-desktop` must not open a second reader against the same
 * session: it is the same app, and the window is already there.
 */
export function showAny(): void {
  const window = anyWindow()
  if (window === null) return

  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()

  /* `focus()` is a no-op while the minimize flag is still set, and the restore
     is queued rather than done: ask once more after it lands. The Rust shell
     needed the same retry on GTK, and this is the same toolkit. */
  setTimeout(() => {
    if (!window.isDestroyed()) window.focus()
  }, 150).unref()
}

/**
 * Every way a document can be replaced, in one place for both windows.
 *
 * `permits` is a function, not an address: the library window's answer depends
 * on which server is in force *now*, and the setup window's does not. Handing
 * a refused navigation to `handoff` is not a fallback — it is the rule for
 * `http(s)` and `mailto`, and the silent refusal of everything else.
 */
function guard(window: BrowserWindow, permits: (url: string) => boolean): void {
  const contents = window.webContents

  contents.on('will-navigate', (event) => {
    if (permits(event.url)) return
    event.preventDefault()
    handoff.offer(event.url)
  })

  /* a redirect is a navigation the page did not ask for: a server answering
     302 towards somewhere else is exactly what this rule exists for */
  contents.on('will-redirect', (event) => {
    if (permits(event.url)) return
    event.preventDefault()
    handoff.offer(event.url)
  })

  contents.setWindowOpenHandler(({ url }) => {
    handoff.offer(url)
    return { action: 'deny' }
  })

  /* a page may not put a guest in the app: a `<webview>` would be a second
     document, in the same process, beside the shell's own screen */
  contents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })
}

/**
 * Whether this navigation may replace the document in the library window. The
 * address is read here, at decision time — never captured (see the header).
 *
 * With no origin in force there is no library window either, and a navigation
 * with nothing legitimate to be is refused.
 */
function permitsLibrary(url: string): boolean {
  const origin = currentOrigin()
  return origin !== null && allows(url, origin.address)
}

/** `app://library/…` and nothing else: the door is one document from one root. */
function sameApp(raw: string): boolean {
  try {
    const url = new URL(raw)
    return url.protocol === `${APP_SCHEME}:` && url.host === APP_HOST
  } catch {
    return false
  }
}

/**
 * Permission handlers for the session both windows share.
 *
 * Nothing is granted. Every permission a renderer can ask for — notifications,
 * geolocation, the microphone, a display capture, the clipboard — is a way out
 * of the app's own surface, and the reader needs none of them: the library it
 * shows is the server's, fetched over the session cookie the page already has.
 * The check handler matters as much as the request handler: it is what a page
 * consults *before* asking, so denying only the request would let a page believe
 * a permission is available and fail later, in a place nobody is watching.
 *
 * The session is shared by both windows, so the second window's call would
 * install a second identical handler; the record keeps it to one.
 */
const hardened = new WeakSet<Session>()

function hardenSession(session: Session): void {
  if (hardened.has(session)) return
  hardened.add(session)

  session.setPermissionRequestHandler((_contents, _permission, callback) => {
    callback(false)
  })
  session.setPermissionCheckHandler(() => false)

  session.on('will-download', (_event, item) => {
    acceptDownload(item)
  })
}

/**
 * Where a download lands, under the name the server suggested.
 *
 * `setSavePath` is synchronous in the handler and that is the whole point: the
 * alternative is Chromium's save dialog, a second window the shell does not
 * own, for a file the owner already asked for by clicking a link.
 */
function acceptDownload(item: DownloadItem): void {
  const target = unique(
    join(downloadsDirectory(), file_name_for(item.getFilename(), item.getURL())),
  )
  item.setSavePath(target)
  console.error(`[library] downloading ${item.getURL()} to ${target}`)

  item.once('done', (_event, outcome) => {
    if (outcome === 'completed') {
      console.error(`[library] saved ${item.getURL()} to ${item.getSavePath()}`)
    } else {
      /* cancelled and interrupted are the same line: the shell never refused
         one, so what is worth saying is that a book did not arrive */
      console.error(`[library] download did not finish: ${item.getURL()}`)
    }
  })
}

/**
 * The platform's download directory. A machine with none configured — no
 * `XDG_DOWNLOAD_DIR`, no `user-dirs.dirs` — falls back to the temp directory,
 * which is what the Rust shell did rather than failing the download outright.
 */
function downloadsDirectory(): string {
  try {
    return app.getPath('downloads')
  } catch {
    return app.getPath('temp')
  }
}

function titleFor(origin: Origin): string {
  /* the hostname, not the host: `Library — nas:8787` would print a port the
     owner never typed, and the title is about which server, not which socket */
  return `Library — ${origin.hostname}`
}

/** The preload, beside the bundled main process inside the app. */
function preloadPath(): string {
  return join(app.getAppPath(), 'dist-electron', 'preload.cjs')
}

/**
 * Applies the shell's zoom now, and again on every finished load.
 *
 * Chromium keeps a zoom level per host in the session, so a window that is
 * created or navigated starts at whatever that host was left at — or at 1.0 for
 * a host nobody has zoomed. Neither is the number this shell is holding, and a
 * menu item that lies is worse than one that does nothing.
 */
function keepsZoom(window: BrowserWindow): void {
  state.applyZoom(window.webContents)
  window.webContents.on('did-finish-load', () => {
    state.applyZoom(window.webContents)
  })
}

/**
 * A failed load is reported, never thrown: the window stays open on whatever
 * Chromium shows for the failure, and a rejected promise here would be an
 * unhandled one in a process nobody reads a stack from.
 */
function load(window: BrowserWindow, url: string): void {
  window.loadURL(url).catch((error: unknown) => {
    console.error(`[library] could not load ${url}: ${describe(error)}`)
  })
}

/** A window reference outlives the window; this is the check that notices. */
function live(window: BrowserWindow | null): BrowserWindow | null {
  return window !== null && !window.isDestroyed() ? window : null
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
