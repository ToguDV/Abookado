/*
 * What the shell process and the setup screen agree on.
 *
 * Types only: no DOM, no `node:` import. This file is compiled twice, once with
 * `types: ["node"]` for `electron/` and once with the DOM lib by the base
 * `tsconfig.json`, so anything it pulled in would have to exist in both worlds.
 * `window.libraryDesktop` is declared where the DOM is (`desktop/lib/bridge.ts`),
 * not here.
 */

export type DesktopSource = 'environment' | 'saved' | null

/**
 * Why a library load failed, in the three sentences the setup screen can
 * act on differently: nothing answered, this machine refused the
 * certificate, or something else went wrong before a page arrived.
 *
 * The kind is decided in the main process (`electron/policy.ts`); the
 * sentences travel with it so the screen never re-derives a verdict from a
 * net error code it should not know exists. `address` is the origin that
 * failed — what the screen prefills and offers to retry — and `code` is
 * Chromium's number, carried for the log line rather than for display.
 */
export type LoadFailureKind = 'unreachable' | 'certificate' | 'failed'

export type LoadFailure = {
  kind: LoadFailureKind
  code: number
  address: string
  title: string
  message: string
}

export type DesktopState = {
  server: string | null
  source: DesktopSource
  overrideError: string | null
  /**
   * The library load that just failed, when the setup window is being put
   * back because of one. One-shot: the main process clears its copy on the
   * first authorised `readState`, so a later read — the menu reopening this
   * screen, a reload — does not resurrect a failure the owner has already
   * been shown and acted on. Absent or `null` on every other read.
   */
  loadFailure?: LoadFailure | null
  configPath: string
  version: string
}

export type Probe = { url: string; reachable: boolean; status: number | null; message: string }

export type DesktopApi = {
  readState(): Promise<DesktopState>
  probeServer(url: string): Promise<Probe>
  connectServer(url: string): Promise<string>
}

/**
 * `ipcMain.handle` answers this instead of throwing: a thrown error reaches the
 * renderer wearing Electron's own prefix, and the setup screen prints the
 * message verbatim. The preload unwraps the failure arm into an `Error`.
 */
export type DesktopReply<T> = { ok: true; value: T } | { ok: false; error: string }

export const DESKTOP_IPC = {
  state: 'desktop:state',
  probe: 'desktop:probe',
  connect: 'desktop:connect',
} as const
