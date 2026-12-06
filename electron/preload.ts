/*
 * The bridge: three methods, and the whole of what the page may ask the shell.
 *
 * `contextBridge` is the only crossing, and it carries values rather than
 * objects — what the renderer receives is a frozen copy of these three
 * functions, with no prototype chain back to this process. That, plus the fact
 * that this file is loaded by the setup window and by no other, is the entire
 * IPC surface of the app: the library window has no preload, so the owner's
 * server has no `libraryDesktop` to call (ADR-0050).
 *
 * The reply is unwrapped here rather than in the screen. `ipcMain.handle` never
 * throws — it answers a `DesktopReply` — because a thrown error reaches the
 * renderer prefixed with Electron's own wording ("Error invoking remote method
 * 'desktop:connect': Error: …"), and the setup screen prints the message
 * verbatim. Re-throwing the failure arm as a plain `Error` is what hands that
 * screen the sentence the app actually wrote.
 */
import { contextBridge, ipcRenderer } from 'electron'
import {
  DESKTOP_IPC,
  type DesktopApi,
  type DesktopReply,
  type DesktopState,
  type Probe,
} from '../shared/desktop.ts'

async function ask<T>(channel: string, ...args: unknown[]): Promise<T> {
  const reply = (await ipcRenderer.invoke(channel, ...args)) as DesktopReply<T>
  if (!reply.ok) throw new Error(reply.error)
  return reply.value
}

const api: DesktopApi = {
  readState: () => ask<DesktopState>(DESKTOP_IPC.state),
  probeServer: (url: string) => ask<Probe>(DESKTOP_IPC.probe, url),
  connectServer: (url: string) => ask<string>(DESKTOP_IPC.connect, url),
}

/* The key `desktop/lib/bridge.ts` declares on `window`, and nothing else is put
   there: every extra name is a capability granted to a page. */
contextBridge.exposeInMainWorld('libraryDesktop', api)
