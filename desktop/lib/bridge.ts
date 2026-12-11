/** The only calls the setup screen makes into the shell process. One file, so
 *  the wire shape of a command is written down once: `electron/preload.ts`
 *  exposes `window.libraryDesktop`, `electron/main.ts` answers it, and a rename
 *  that misses one of the two fails at the call. `shared/desktop.ts` owns the
 *  types and the channel names both ends compile against. */
import type { DesktopApi, DesktopState, Probe } from '../../shared/desktop'

export type {
  DesktopApi,
  DesktopSource,
  DesktopState,
  LoadFailure,
  LoadFailureKind,
  Probe,
} from '../../shared/desktop'

declare global {
  interface Window {
    /** Written by the preload before the page runs, and absent in every window
     *  that is not the setup screen — the library window gets no preload at
     *  all, which is what keeps the owner's server out of the shell. */
    libraryDesktop?: DesktopApi
  }
}

/** False when this bundle is opened in a browser instead of the app window. */
export function inDesktop(): boolean {
  return typeof window !== 'undefined' && Boolean(window.libraryDesktop)
}

/** The bridge, or the sentence the screen shows when it was opened as a page.
 *  Every member stays `async` so this refusal arrives as a rejected promise:
 *  `ConnectScreen` awaits and `.catch`es these calls, and a synchronous throw
 *  would escape the handler that prints the message. */
async function bridge(): Promise<DesktopApi> {
  if (typeof window === 'undefined' || !window.libraryDesktop) {
    throw new Error('This screen needs the app window.')
  }
  return window.libraryDesktop
}

export function readState(): Promise<DesktopState> {
  return bridge().then((desktop) => desktop.readState())
}

/** A rejected promise is "that is not an address"; an answer with
 *  `reachable: false` is a server that did not answer like a library, which the
 *  owner may override. */
export function probeServer(url: string): Promise<Probe> {
  return bridge().then((desktop) => desktop.probeServer(url))
}

export function connectServer(url: string): Promise<string> {
  return bridge().then((desktop) => desktop.connectServer(url))
}
