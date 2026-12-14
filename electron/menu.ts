/*
 * The menu bar: the part of an app a window with no chrome still needs.
 *
 * The labels and the accelerators are the Rust menu's (`menu.rs`) word for
 * word, because they are UI copy the owner has already learned, and the shape
 * is the same two submenus: `Abookado` for the app-level actions — which server,
 * out to the real browser, quit — and `View` for what a browser would have put
 * in a toolbar. Everything else the reader already has in the page — the shelf,
 * the table of contents, the reader's settings — and a second copy in a native
 * menu would be two places to keep in step.
 *
 * Zoom here is the *window's* zoom, not the reader's type size: that one is the
 * page's, saved with the book's settings, and it changes how a book is set. The
 * value is kept in `state.ts` (a menu position, not a preference) and re-applied
 * by `windows.ts` whenever a window is created or finishes loading, or the
 * number this menu prints would stop being true.
 */
import { Menu, app, shell, type MenuItemConstructorOptions } from 'electron'
import * as state from './state.ts'
import { currentOrigin, libraryWindow, setupWindow, targetWindow } from './windows.ts'

/** A tenth per step, clamped: the wheel's range is the one a page can bear. */
const ZOOM_STEP = 0.1
const MIN_ZOOM = 0.5
const MAX_ZOOM = 3.0

/**
 * Installs the one application menu. Called once, at boot: Electron applies it
 * to every window created afterwards, including the reader's, which is why the
 * items act on `targetWindow()` rather than on a window captured here.
 */
export function installMenu(): void {
  const template: MenuItemConstructorOptions[] = [
    {
      label: 'Abookado',
      submenu: [
        {
          label: 'Change server…',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => {
            setupWindow()
          },
        },
        {
          label: 'Reload from server',
          accelerator: 'CmdOrCtrl+Shift+R',
          click: () => {
            reloadFromServer()
          },
        },
        { label: 'Open in browser', click: () => openInBrowser() },
        { type: 'separator' },
        {
          label: 'Quit Abookado',
          /* no role: `role: 'quit'` labels itself, and this menu spells the
             item the way the app is named everywhere else */
          click: () => app.quit(),
        },
      ],
    },
    {
      label: 'View',
      submenu: [
        {
          label: 'Reload',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            targetWindow()?.reload()
          },
        },
        { type: 'separator' },
        {
          label: 'Zoom in',
          accelerator: 'CmdOrCtrl+=',
          click: () => zoomBy(ZOOM_STEP),
        },
        {
          label: 'Zoom out',
          accelerator: 'CmdOrCtrl+-',
          click: () => zoomBy(-ZOOM_STEP),
        },
        {
          label: 'Actual size',
          accelerator: 'CmdOrCtrl+0',
          click: () => applyZoom(1),
        },
        { type: 'separator' },
        {
          label: 'Toggle full screen',
          accelerator: 'F11',
          click: () => toggleFullScreen(),
        },
      ],
    },
  ]

  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/**
 * The address this run is on, or nothing to reload.
 *
 * `libraryWindow` is the "open it, or navigate the one that is open" operation,
 * which is what makes this different from `Reload`: `Reload` re-fetches
 * whatever document happens to be loaded — an error page included — while this
 * asks the server for the app itself. It is the way out of a page that failed.
 */
function reloadFromServer(): void {
  const origin = currentOrigin()
  if (origin === null) return
  libraryWindow(origin)
}

/** The same address, in the real browser: where a session can be inspected. */
function openInBrowser(): void {
  const origin = currentOrigin()
  if (origin === null) return
  shell.openExternal(origin.address).catch((error: unknown) => {
    console.error(`[abookado] could not open the system browser: ${describe(error)}`)
  })
}

function zoomBy(delta: number): void {
  /* a tenth at a time, rounded: 1 + 0.1 three times is 1.3000000000000003, and
     the accumulated float must not drift past the step it claims to take */
  applyZoom(state.getZoom() + delta)
}

function applyZoom(value: number): void {
  const factor = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100))
  state.setZoom(factor)
  const window = targetWindow()
  if (window !== null) state.applyZoom(window.webContents)
}

function toggleFullScreen(): void {
  const window = targetWindow()
  if (window === null) return
  window.setFullScreen(!window.isFullScreen())
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
