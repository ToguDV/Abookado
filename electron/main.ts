/*
 * Boot: one instance, one address, three channels.
 *
 * Everything the reader shows — the shelf, the engine, the session — is the
 * server's, loaded from its own origin (ADR-0050), and nothing here keeps a
 * copy to fall back on: the shell bundles the setup screen and no book, so a
 * dead network is a failed load, not a cached shelf (ADR-0064, ADR-0095). The
 * shell owns exactly one thing it has to get right: which origin the window is
 * allowed to be, and what happens to everything else. That answer is decided
 * once, here, and handed to `windows.ts` as a reader rather than a copy.
 *
 * The process also has to exist once. Two copies of this app would be two
 * windows writing progress for one book against one session, which is the
 * capture-time merge of ADR-0040 being asked to reconcile a person with
 * themselves. So: a single-instance lock, and a second launch focuses the
 * window the first one already has.
 */
import { app, ipcMain } from 'electron'
import { existsSync, mkdirSync, renameSync } from 'node:fs'
import { join } from 'node:path'
import {
  DESKTOP_IPC,
  type DesktopReply,
  type DesktopSource,
  type DesktopState,
  type Probe,
} from '../shared/desktop.ts'
import { installAppProtocol } from './appProtocol.ts'
import {
  CONFIG_FILE,
  ENV_OVERRIDE,
  OriginError,
  parseOrigin,
  resolve,
  save,
  type Origin,
} from './config.ts'
import { installMenu } from './menu.ts'
import { probeServer } from './probe.ts'
import * as windows from './windows.ts'

const APP_NAME = 'Abookado'
/** The name the shell shipped under before ADR-0096; its profile is moved once. */
const LEGACY_APP_NAME = 'Library'

app.setName(APP_NAME)

/*
 * `desktop.json` and `window.json` live in `userData`. Both paths are set before
 * anything reads them, and the explicit path is what makes a dev run and a
 * packaged build agree on where the owner's address is: Electron would
 * otherwise derive the directory from the name it happened to be started with,
 * and "my address is gone" is not a difference a build should ever introduce.
 *
 * The directory has to exist first — `app.setPath` throws on a path that does
 * not, which is documented and surprising.
 */
const appData = app.getPath('appData')
const userData = join(appData, APP_NAME)
const legacyUserData = join(appData, LEGACY_APP_NAME)

/*
 * The profile moved with the name: an existing `Library` directory beside the new
 * one holds `desktop.json` and the session cookie, so it is renamed into place
 * before the new directory is created. A rename that fails is not fatal — a fresh
 * profile is better than a window that never opens.
 */
try {
  if (!existsSync(userData) && existsSync(legacyUserData)) renameSync(legacyUserData, userData)
} catch {
  /* start with a fresh profile */
}
mkdirSync(userData, { recursive: true })
app.setPath('userData', userData)

/** The app's memory: what it opens, where that answer came from, and why it may
 *  have been refused. This is the whole of the shell's data (ADR-0050). */
type Desktop = {
  /** The saved address's file, printed in the setup screen's own warnings. */
  readonly configPath: string
  /** `LIBRARY_URL` set the address, so it owns the file's meaning for this run. */
  readonly envOwned: boolean
  origin: Origin | null
  source: DesktopSource
  /** Set only when `LIBRARY_URL` was present and refused. */
  overrideError: string | null
}

/**
 * What this run is pointed at, decided once.
 *
 * Three answers, and the third is not a fourth: `LIBRARY_URL` set to something
 * that is not an origin is *reported* — the setup window prints it and the
 * field stays empty — rather than falling back to the saved address, because
 * opening a different server while a typo sits in the environment is how a
 * debugging session becomes a data-entry mistake.
 */
function readDesktop(): Desktop {
  const configPath = join(app.getPath('userData'), CONFIG_FILE)
  const resolution = resolve(process.env[ENV_OVERRIDE], configPath)

  switch (resolution.kind) {
    case 'ready':
      return {
        configPath,
        envOwned: resolution.source === 'environment',
        origin: resolution.origin,
        source: resolution.source,
        overrideError: null,
      }
    case 'missing':
      /* absent, unreadable, foreign or malformed: no answer, and the setup
         window opens with an empty field the owner can recover from */
      return { configPath, envOwned: false, origin: null, source: null, overrideError: null }
    case 'invalid-override':
      return {
        configPath,
        envOwned: false,
        origin: null,
        source: null,
        overrideError: resolution.message,
      }
  }
}

const desktop = readDesktop()

/*
 * The windows ask for the address; they never keep one. The reader is a closure
 * over this binding, so a connect that replaces the origin is visible to the
 * next navigation decision without anything having to be re-registered.
 */
windows.readOriginFrom(() => desktop.origin)

/**
 * The sentence a refusal carries.
 *
 * `OriginError` is deliberately not an `Error` — its message is a method, so it
 * can interpolate the address it refused — and everything else that reaches
 * here is a failed write, whose message the owner needs as much as the address.
 */
function sentence(error: unknown): string {
  if (error instanceof OriginError) return error.message()
  if (error instanceof Error) return error.message
  return String(error)
}

/** The renderer's argument as the string the rules take. Anything that is not
 *  one becomes the empty address, which `parseOrigin` refuses with a sentence
 *  written for a person rather than one about IPC types. */
function text(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

/**
 * One channel, answered as a `DesktopReply`.
 *
 * `ipcMain.handle` is never allowed to throw: a thrown error reaches the
 * renderer wearing Electron's prefix — "Error invoking remote method
 * 'desktop:connect': Error: …" — and the setup screen prints the message
 * verbatim, so the sentence has to arrive clean. `preload.ts` is the other half
 * of that bargain and unwraps the failure arm into an `Error`.
 *
 * Only the setup window may ask. The library window has no preload, so it
 * cannot reach these at all; the sender check is the belt to that braces, and
 * it is the direct replacement for the capability file the previous shell
 * needed (ADR-0051).
 */
function answer<T>(channel: string, run: (args: unknown[]) => T | Promise<T>): void {
  ipcMain.handle(channel, async (event, ...args): Promise<DesktopReply<T>> => {
    const setup = windows.setupContents()
    if (setup === null || event.sender.id !== setup.id) {
      return { ok: false, error: 'Only the connect window can ask the app for an address.' }
    }
    try {
      return { ok: true, value: await run(args) }
    } catch (error) {
      return { ok: false, error: sentence(error) }
    }
  })
}

/**
 * What the setup screen draws itself from.
 *
 * `loadFailure` is *taken*, not read: the pending failure is one-shot (see
 * `windows.ts`), and this is the only place it is consumed. `answer` has
 * already refused any sender that is not the setup window by the time this
 * runs, so a refused ask cannot spend a failure meant for that screen —
 * and a screen that reads state a second time gets `null`, because the
 * first read already handed the failure to the page that showed it.
 */
function desktopState(): DesktopState {
  return {
    server: desktop.origin === null ? null : desktop.origin.address,
    source: desktop.source,
    overrideError: desktop.overrideError,
    loadFailure: windows.takeLoadFailure(),
    configPath: desktop.configPath,
    version: app.getVersion(),
  }
}

/**
 * Saves the address and opens the library in its own window.
 *
 * The save happens before the window exists, so a refused write is reported
 * while the setup window can still show it — the library window is what
 * replaces that screen. With `LIBRARY_URL` in force nothing is written: an
 * override is for a run, and a development address must not replace the server
 * the owner saved.
 */
async function connect(raw: string): Promise<string> {
  const origin = parseOrigin(raw)

  let source: DesktopSource = 'saved'
  if (desktop.envOwned) {
    source = 'environment'
  } else {
    try {
      await save(desktop.configPath, origin)
    } catch (error) {
      throw new Error(
        `The address works, but it could not be saved to ${desktop.configPath}: ${sentence(error)}`,
      )
    }
  }

  /* In force before the window exists: the navigation policy reads this, and a
     window told its server after its first navigation would refuse the load it
     is being opened for. */
  desktop.origin = origin
  desktop.source = source
  /* an address is in force, so the reason the setup screen opened is gone */
  desktop.overrideError = null

  try {
    windows.libraryWindow(origin)
  } catch (error) {
    throw new Error(`The address was accepted, but the window could not open: ${sentence(error)}`)
  }

  return origin.address
}

/*
 * The three channels exist before any window that could ask: a renderer's first
 * `invoke` happens on its first paint, which is after this module has run.
 */
answer<DesktopState>(DESKTOP_IPC.state, () => desktopState())
answer<Probe>(DESKTOP_IPC.probe, (args) => probeServer(text(args[0]), app.getVersion()))
answer<string>(DESKTOP_IPC.connect, (args) => connect(text(args[0])))

function boot(): void {
  /* after ready, and before the window that loads it: `protocol.handle` is only
     accepted once the app is ready, and a window opened without it shows a
     blank document whose policy never arrives */
  installAppProtocol()
  installMenu()

  const origin = desktop.origin
  if (origin !== null) windows.libraryWindow(origin)
  else windows.setupWindow()
}

/* A second launch is the same app asking for attention: it focuses the window
   this one already has, rather than opening a second reader against the same
   session. The lock is released by the process exiting. */
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    windows.showAny()
  })

  app.whenReady().then(boot).catch((error: unknown) => {
    console.error(`[library] the app could not start: ${sentence(error)}`)
    app.exit(1)
  })
}

/* Linux is the only target (deb and AppImage), and a window-less app on Linux is
   a process nobody can reach — there is no dock to click to get one back. So the
   last window closing quits. */
app.on('window-all-closed', () => {
  app.quit()
})
