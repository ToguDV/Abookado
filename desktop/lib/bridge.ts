/** The only calls the desktop shell makes into Rust. One file, so the wire
 *  shape of a command is written down once: `src-tauri/src/lib.rs` is the
 *  other end, and a rename that misses one of the two fails at the call. */
import { invoke, isTauri } from '@tauri-apps/api/core'

export type DesktopState = {
  server: string | null
  source: 'environment' | 'saved' | null
  overrideError: string | null
  configPath: string
  version: string
}

export type Probe = {
  url: string
  reachable: boolean
  status: number | null
  message: string
}

/** False when this bundle is opened in a browser instead of the app window. */
export const inDesktop = isTauri

export function readState(): Promise<DesktopState> {
  return invoke<DesktopState>('desktop_state')
}

/** `Err` is "that is not an address"; an answer with `reachable: false` is a
 *  server that did not answer like a library, which the owner may override. */
export function probeServer(url: string): Promise<Probe> {
  return invoke<Probe>('probe_server', { url })
}

export function connectServer(url: string): Promise<string> {
  return invoke<string>('connect_server', { url })
}
