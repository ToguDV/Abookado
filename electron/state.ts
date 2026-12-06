/*
 * What the shell remembers between runs, and what it only remembers for one.
 *
 * The rectangle is a fact about the owner's screen and outlives a quit; the
 * zoom is a menu position and does not, which is the split the previous
 * shell's window-state plugin had (ADR-0051). Both live here because both are the
 * window's and not the page's: nothing in the reader may move the app's window,
 * and a page that could would be able to take the menu's number out of its
 * hands.
 *
 * `window.json` is written late and rarely. A drag fires `move` on every pixel,
 * so the write is debounced; a window that closes with one still pending
 * flushes it, or closing the app right after moving it would lose exactly the
 * move the owner just made.
 */
import { app, screen, type BrowserWindow, type Rectangle, type WebContents } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/** The file, inside the user-data directory Electron was pointed at. */
export const WINDOW_FILE = 'window.json'

/** Long enough that a drag is one write, short enough that a crash is cheap. */
const WRITE_DELAY_MS = 400

/**
 * The saved rectangle, plus whether it was maximized.
 *
 * `maximized` is stored rather than inferred: a window remembered as 1180×820
 * and reopened maximized on one screen must come back maximized on the other,
 * and the two facts are one fact to the owner.
 */
export type WindowBounds = Rectangle & { maximized: boolean }

/**
 * The page zoom, in memory only. It is set by the menu and by nothing else: the
 * reader has its own type size, and the two are different promises — this one
 * changes how large the window draws, and survives neither a quit nor a
 * navigation on its own.
 */
let zoom = 1

/** The rectangle written by the last `write` that has not landed yet. */
let pending: WindowBounds | null = null
let timer: ReturnType<typeof setTimeout> | null = null

export function getZoom(): number {
  return zoom
}

export function setZoom(value: number): void {
  zoom = value
}

/**
 * Re-applies the zoom to a window.
 *
 * Chromium keeps a zoom level per host in the session, so a window that is
 * created or navigated starts at whatever that host was left at — or at 1.0 for
 * a host nobody has zoomed. Neither is the number this shell is holding, and a
 * menu item that lies is worse than one that does nothing, so `windows.ts`
 * calls this on creation and on `did-finish-load`.
 */
export function applyZoom(contents: WebContents): void {
  contents.setZoomFactor(zoom)
}

/**
 * The saved rectangle, if it is still somewhere the owner can see it.
 *
 * A monitor that was unplugged, or a laptop docked to a different panel, leaves
 * a rectangle no display answers: restoring it opens the window off screen,
 * where nothing can be clicked and no menu can be reached. So the file is used
 * only when the rectangle overlaps a display's **work area** — not its bounds,
 * because a window saved underneath a taskbar is on the screen and still not
 * usable.
 *
 * Anything unreadable, malformed or of the wrong shape is no answer, the same
 * way `desktop.json` treats a file it cannot trust: the window opens at its own
 * default size, which the owner can recover from. Refusing to open is not.
 */
export function read(): WindowBounds | null {
  let raw: string
  try {
    raw = readFileSync(file(), 'utf8')
  } catch {
    return null
  }

  let stored: unknown
  try {
    stored = JSON.parse(raw)
  } catch {
    return null
  }

  if (!isBounds(stored)) return null
  return overlapsAnyDisplay(stored) ? stored : null
}

/**
 * Remembers `bounds` — deferred, so a drag is one write.
 *
 * The caller is `track`, which supplies the view of a live window; nothing else
 * has a rectangle worth keeping.
 */
export function write(bounds: WindowBounds): void {
  pending = bounds
  if (timer !== null) clearTimeout(timer)
  timer = setTimeout(flush, WRITE_DELAY_MS)
}

/**
 * Follows a window from now on.
 *
 * Only the window worth remembering is tracked: the library window, which the
 * owner resizes and moves. The setup window is a fixed, centred door whose size
 * is a design decision rather than a preference, and saving it would let a
 * stray drag decide how large the app's first screen is next time.
 */
export function track(window: BrowserWindow): void {
  /* `getNormalBounds`, not `getBounds`: while maximized the latter is the work
     area, and remembering that as the normal size would leave the window with
     no size of its own to return to */
  const remember = (): void => write({ ...window.getNormalBounds(), maximized: window.isMaximized() })

  window.on('resize', remember)
  window.on('move', remember)
  window.on('maximize', remember)
  window.on('unmaximize', remember)
  /* `close` rather than `closed`: once the window is gone there is no rectangle
     to ask it for, and the debounce would die with the process */
  window.on('close', () => {
    remember()
    flush()
  })
}

function flush(): void {
  if (timer !== null) {
    clearTimeout(timer)
    timer = null
  }
  const bounds = pending
  pending = null
  if (bounds === null) return

  const path = file()
  try {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, `${JSON.stringify(bounds, null, 2)}\n`)
  } catch {
    /* a window that cannot write down where it was is not a window that cannot
       open, and there is nothing the owner could do about it from here */
  }
}

/**
 * Resolved when it is asked for, not when this module is imported: `main.ts`
 * sets `userData` at boot, and a constant captured at import time would be the
 * directory Electron guessed before it was told.
 */
function file(): string {
  return join(app.getPath('userData'), WINDOW_FILE)
}

/** The file is a boundary — hand-editable — so its shape is checked, not cast. */
function isBounds(value: unknown): value is WindowBounds {
  if (typeof value !== 'object' || value === null) return false
  const saved = value as Record<string, unknown>
  const x = count(saved.x)
  const y = count(saved.y)
  const width = count(saved.width)
  const height = count(saved.height)
  if (x === null || y === null || width === null || height === null) return false
  if (width <= 0 || height <= 0) return false
  return typeof saved.maximized === 'boolean'
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function overlapsAnyDisplay(bounds: Rectangle): boolean {
  return screen.getAllDisplays().some((display) => overlaps(bounds, display.workArea))
}

/** A positive overlap: a window sharing one pixel with a display is not on it. */
function overlaps(a: Rectangle, b: Rectangle): boolean {
  return (
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
  )
}
