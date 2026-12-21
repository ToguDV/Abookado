/**
 * What may happen inside the library window, as rules a test can call.
 *
 * The library window is a view of the owner's server, and these policies keep
 * it behaving like an app rather than a browser tab that wandered in
 * (ADR-0050):
 *
 * - **The origin is the app.** A navigation inside it replaces the document;
 *   a link to anywhere else leaves the window and is handed to the system
 *   browser. The address is an argument, never a copy kept here, because the
 *   window is reused when the owner changes server and a captured address would
 *   veto the very navigation that change exists to perform.
 * - **A chapter is not an origin.** `blob:` and `data:` are how the engine hands
 *   a section to the paginator (ADR-0021), and `about:` is the blank page a new
 *   frame starts on, so all three pass; every other scheme is refused. A
 *   `mailto:` is a link, and a `file:` is not something a page may open.
 * - **A download is a download.** The server names the file in
 *   `Content-Disposition`, and that name is the *server's* choice of a path on
 *   this machine: only its last component is kept, so a `..` in it cannot walk
 *   out of the download directory.
 * - **A failed load is classified, not shown raw.** When the main frame cannot
 *   load at all, Chromium's error page is nobody's idea of an app surface
 *   (ADR-0055). `classifyLoadFailure` says which of three failures it was —
 *   nothing answered, or this machine refused the certificate, or something
 *   else — because the three want different sentences, and only the first
 *   two are the owner's to fix by checking the address or the server.
 *
 * Nothing here imports `electron`. These are the rules; `windows.ts` is the
 * wiring that applies them to a `BrowserWindow`, and the split is what lets the
 * whole table be checked without a display.
 */
import { existsSync } from 'node:fs'
import type { LoadFailure, LoadFailureKind } from '../shared/desktop.ts'

/** Schemes that are a document the engine made, not an address to leave for. */
const ENGINE_SCHEMES = new Set(['blob:', 'data:', 'about:'])

/** Schemes the system browser can be asked to take. */
const HANDOFF_SCHEMES = new Set(['http:', 'https:', 'mailto:'])

/**
 * Two navigations of the same address inside this window are one launch of the
 * system browser. A single navigation is reported more than once, which is how
 * a page with three cross-origin iframes would otherwise open three tabs.
 */
const ONE_OPEN_PER_MS = 3000

/** Control characters (Cc), the set Rust's `char::is_control` scrubs. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g

function parse(raw: string): URL | null {
  try {
    return new URL(raw)
  } catch {
    /* a raw string from the webContents layer can be anything; no parse means
       no origin, and refusing is the only answer that cannot be wrong */
    return null
  }
}

/** `scheme://host[:port]` for an http(s) address, else null. */
function originOf(raw: string): string | null {
  const url = parse(raw)
  if (url === null) return null
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return url.origin
}

/**
 * Whether this navigation may replace the document in the library window.
 *
 * `address` is the origin in force, read at decision time. It is compared as a
 * parsed origin rather than as a string, so a saved address written with a
 * trailing slash still matches the window it names and a default port is not a
 * difference.
 */
export function allows(rawUrl: string, address: string): boolean {
  const url = parse(rawUrl)
  if (url === null) return false
  if (ENGINE_SCHEMES.has(url.protocol)) return true
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return false
  const origin = originOf(address)
  return origin !== null && url.origin === origin
}

/**
 * The address to hand to the system browser, or `null` when the shell must stay
 * out of it.
 *
 * Exported because a refused navigation and a new-window request are one rule:
 * whatever a page offers, exactly these schemes may become a browser launch.
 */
export function externalTarget(rawUrl: string): string | null {
  const url = parse(rawUrl)
  if (url === null || !HANDOFF_SCHEMES.has(url.protocol)) return null
  return url.href
}

/**
 * The one-open-per-window rule, with its clock passed in.
 *
 * The record is a single address and its time, not a lockout: a *different*
 * link inside the window is a different click and must open, or the reader
 * would lose it. Only the same address offered again while the window is open
 * is suppressed, because that is the same launch reported twice.
 */
export class ExternalHandoff {
  private recent: { target: string; at: number } | null = null

  /**
   * `open` is supplied by `windows.ts`, which owns the log line when the system
   * refuses; this class only counts what it handed over.
   */
  constructor(
    private readonly open: (url: string) => void,
    private readonly windowMs = ONE_OPEN_PER_MS,
  ) {}

  /**
   * Offers one URL to the opener. Returns `true` when it was handed over,
   * `false` when the scheme is not a link or the window swallowed a repeat.
   */
  offer(rawUrl: string, now = Date.now()): boolean {
    const target = externalTarget(rawUrl)
    /* refused in silence: a `file:` or `javascript:` link is not something to
       open anywhere, and the page that offered it gets no reply either way */
    if (target === null) return false
    const { recent } = this
    if (recent !== null && recent.target === target && now - recent.at < this.windowMs) {
      return false
    }
    this.recent = { target, at: now }
    this.open(target)
    return true
  }
}

/**
 * Chromium net error codes that mean the destination itself did not answer:
 * the connection was refused, reset, closed or timed out, the name did not
 * resolve, the address is unreachable, or the network is gone. The list is
 * explicit rather than the whole 100–199 connection range, because that
 * range also holds failures that are not a dead address — an SSL protocol
 * error (-107) or a proxy tunnel that could not be established (-111) want
 * the generic sentence, not "check that the server is up".
 */
const NO_ANSWER = new Set([
  -100, // ERR_CONNECTION_CLOSED
  -101, // ERR_CONNECTION_RESET
  -102, // ERR_CONNECTION_REFUSED
  -103, // ERR_CONNECTION_ABORTED (timed out awaiting an acknowledgement)
  -104, // ERR_CONNECTION_FAILED
  -105, // ERR_NAME_NOT_RESOLVED
  -106, // ERR_INTERNET_DISCONNECTED
  -109, // ERR_ADDRESS_UNREACHABLE
  -118, // ERR_CONNECTION_TIMED_OUT
  -137, // ERR_NAME_RESOLUTION_FAILED
  -138, // ERR_NETWORK_ACCESS_DENIED
])

/**
 * The sentence each kind carries to the setup screen, written once here so
 * a classification and its wording cannot drift apart: the screen renders
 * `title` and `message` verbatim and adds only the failing address.
 */
const FAILURE_COPY: Record<LoadFailureKind, { title: string; message: string }> = {
  unreachable: {
    title: 'That address did not answer',
    message:
      'Nothing answered there. The server may be down, or its name may not resolve — check the address, then try again.',
  },
  certificate: {
    title: 'The certificate was refused',
    message:
      'This machine refused the certificate that address presents, so the library window did not open. Check that the address is yours and that its certificate is in date and trusted here, then try again.',
  },
  failed: {
    title: 'The library could not load',
    message: 'The load failed before a page arrived. Check the address, then try again.',
  },
}

/**
 * Classifies a failed main-frame load by Chromium's net error code.
 *
 * Certificate failures are a range, not a list: Chromium's own error table
 * reserves -200…-299 for them (a name mismatch, a date outside the
 * certificate's validity, an untrusted authority, and their relatives all
 * land there), and a new certificate code joins by falling in the range
 * rather than by an edit here. Everything that is neither a certificate
 * refusal nor one of the no-answer codes above — including codes nobody
 * has enumerated — is the generic failure: the setup window still comes
 * back, it just does not claim to know why.
 *
 * `address` is the failing URL reduced to its origin, which is the address
 * the setup screen prefills; a URL with no http(s) origin keeps its raw
 * string, because the caller has already refused anything that is not the
 * origin in force and a verbatim string is the only honest answer left.
 *
 * Whether the failure is the main frame's, and of the origin in force, is
 * the caller's to decide (`windows.ts`): this function only reads the code
 * it is handed, which is what keeps the table below testable without a
 * window.
 */
export function classifyLoadFailure(errorCode: number, rawUrl: string): LoadFailure {
  const kind: LoadFailureKind =
    errorCode <= -200 && errorCode >= -299
      ? 'certificate'
      : NO_ANSWER.has(errorCode)
        ? 'unreachable'
        : 'failed'
  const copy = FAILURE_COPY[kind]
  return {
    kind,
    code: errorCode,
    address: originOf(rawUrl) ?? rawUrl,
    title: copy.title,
    message: copy.message,
  }
}

/** The last component of a POSIX path, or `null` when it names no file. */
function lastComponent(path: string): string | null {
  const trimmed = path.replace(/\/+$/, '')
  const name = trimmed.slice(trimmed.lastIndexOf('/') + 1)
  /* `.`, `..` and `/` are a directory's name for itself, not a file's; `..`
     is the one a hostile `Content-Disposition` reaches for */
  if (name === '' || name === '.' || name === '..') return null
  return name
}

/** The last segment of the URL's path, or `null` when it has none. */
function lastSegment(url: URL): string | null {
  const segments = url.pathname.split('/')
  const name = segments[segments.length - 1] ?? ''
  return name === '' ? null : name
}

/**
 * The server's name for a file, reduced to one path component.
 *
 * The name arrives with the download directory already attached, so keeping the
 * last component is what refuses a `../` in it; a name of `..`, `.` or nothing
 * reduces to no answer, the URL's own last segment answers instead, and a window
 * that still has no name gets one. Control characters become `_` so a printed
 * path cannot rewrite a terminal or a shell history.
 */
export function file_name_for(suggested: string, rawUrl: string): string {
  const url = parse(rawUrl)
  const candidates = [lastComponent(suggested), url === null ? null : lastSegment(url)]
  for (const candidate of candidates) {
    const cleaned = candidate === null ? '' : candidate.replace(CONTROL, '_').trim()
    /* trimming can turn ` .. ` into a directory's own name again */
    if (cleaned !== '' && cleaned !== '.' && cleaned !== '..') return cleaned
  }
  return 'download'
}

/**
 * A path that is free, counting `(1)`, `(2)`… beside the one that is not.
 *
 * wry counted for the destination it chose; one we chose needs the same
 * courtesy, or the second copy of a book overwrites the first. The count stops
 * at 1000: past that the name is not what went wrong, and the caller still gets
 * a path inside the directory it asked for.
 */
export function unique(path: string): string {
  if (!existsSync(path)) return path

  const trimmed = path.replace(/\/+$/, '') || path
  const slash = trimmed.lastIndexOf('/')
  const dir = slash < 0 ? '' : trimmed.slice(0, slash + 1)
  const base = trimmed.slice(slash + 1)
  const dot = base.lastIndexOf('.')
  /* a leading dot is a name, not an extension: `.bookmarks` keeps its dot */
  const stem = dot > 0 ? base.slice(0, dot) : base
  const extension = dot > 0 ? base.slice(dot) : ''

  for (let count = 1; count < 1000; count += 1) {
    const candidate = `${dir}${stem} (${count})${extension}`
    if (!existsSync(candidate)) return candidate
  }
  return path
}
