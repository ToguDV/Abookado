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

export type DesktopState = {
  server: string | null
  source: DesktopSource
  overrideError: string | null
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
