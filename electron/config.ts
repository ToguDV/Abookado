/*
 * The one piece of state the desktop shell owns: which server it opens.
 *
 * The window is a view of the owner's library, not a second copy of it
 * (ADR-0050). That makes this module the whole of the app's data: an origin,
 * validated once, saved as JSON in the platform's user-data directory, and
 * overridable with `LIBRARY_URL` for development and for a smoke run.
 *
 * Two rules live here so no caller can forget them:
 *
 * - **http or https, and nothing else.** A `file:`, `javascript:` or `data:`
 *   address in a BrowserWindow that holds a saved login is an exfiltration
 *   path, not a typo, and `new URL()` alone accepts all three.
 * - **The origin root.** The client asks for absolute `/api/…` paths and the
 *   built bundle requests its assets from `/` as well (the web client is one
 *   plain online page, ADR-0064), so a library served under a sub-path would
 *   half-work. It is refused with a message that says why, because "it loads
 *   and then every request 404s" is worse than "that address has a folder in
 *   it".
 *
 * Nothing here imports `electron`: the rules are testable without a display,
 * and boot must be able to ask these questions before there is an `app`.
 */

import { readFileSync } from 'node:fs'
import { mkdir, open, rename, type FileHandle } from 'node:fs/promises'
import { dirname } from 'node:path'

/** Set with a value (`LIBRARY_URL=https://…`) to skip the saved address. */
export const ENV_OVERRIDE = 'LIBRARY_URL'
/** The file inside the platform's user-data directory. */
export const CONFIG_FILE = 'desktop.json'
/** Bumped when the file's shape changes; an unknown version is "no address". */
export const CONFIG_VERSION = 1

/** A validated origin: `https://host[:port]`, or `http://` for a LAN box. */
export type Origin = {
  /** `https://host[:port]` — no trailing slash, no default port. */
  readonly address: string
  /**
   * The URL a window can navigate to. Always carries the `/` path, which is
   * what a BrowserWindow loads; `address` is what the setup screen prints.
   */
  readonly href: string
  /** Just the host, for a window title: `Abookado — ${hostname}`. */
  readonly hostname: string
}

/**
 * Why an address was refused. Each variant carries the data its sentence
 * needs, not a code: the setup window prints the sentence verbatim.
 */
export type OriginRefusal =
  | { readonly kind: 'empty' }
  | { readonly kind: 'unparsable' }
  | { readonly kind: 'no-host' }
  | { readonly kind: 'unsupported-scheme'; readonly scheme: string }
  | { readonly kind: 'credentials' }
  | { readonly kind: 'query' }
  | { readonly kind: 'fragment' }
  | { readonly kind: 'sub-path'; readonly path: string }
  | { readonly kind: 'port' }

/**
 * A refusal with its sentence.
 *
 * Deliberately not an `Error` subclass: the sentence is a method here because
 * two of them interpolate data, and `Error.message` is a string field that a
 * same-named method cannot override. `toString()` keeps it printable in a log.
 */
export class OriginError {
  readonly reason: OriginRefusal

  constructor(reason: OriginRefusal) {
    this.reason = reason
  }

  message(): string {
    const reason = this.reason
    switch (reason.kind) {
      case 'empty':
        return 'Enter the address of your library, for example https://library.example, and try again.'
      case 'unparsable':
        return 'That is not an address I can read. Write it as a domain, like library.example.'
      case 'no-host':
        return 'That address has no host.'
      case 'unsupported-scheme':
        return `Only http and https open a library; “${reason.scheme}:” cannot. Point the app at the server's own address.`
      case 'credentials':
        return 'An address that carries a user and a password is refused. Sign in on the server instead: the session cookie is the door.'
      case 'query':
        return 'Drop the query string: the address is an origin, not a page.'
      case 'fragment':
        return 'Drop the #fragment: the address is an origin, not a page.'
      case 'sub-path':
        return `The library has to be served at the root of its address: “${reason.path}” is a sub-path. Point at the domain, not at a folder.`
      case 'port':
        return 'A port has to be a number between 1 and 65535.'
    }
  }

  toString(): string {
    return this.message()
  }
}

function isWebScheme(url: URL): boolean {
  return url.protocol === 'http:' || url.protocol === 'https:'
}

/** `url.protocol` keeps its colon; the sentences and the data do not. */
function schemeOf(url: URL): string {
  return url.protocol.replace(/:$/, '')
}

/**
 * A bare host gets `https://`: it is the scheme a personal server has, and the
 * error for a wrong guess is the setup window's own warning, not a dead app.
 */
function withDefaultScheme(raw: string): URL {
  try {
    return new URL(`https://${raw}`)
  } catch {
    /* a scheme-less host with a port out of range is the owner's number, not
       an unreadable address — the URL parser throws before it can say which
       (ADR-0069) */
    const written = /^[^/?#]*:(\d+)(?:[/?#]|$)/.exec(raw)?.[1]
    if (written !== undefined && (Number(written) < 1 || Number(written) > 65535)) {
      throw new OriginError({ kind: 'port' })
    }
    throw new OriginError({ kind: 'unparsable' })
  }
}

/**
 * Parses what the owner typed into an origin.
 *
 * A bare host gets `https://`: it is the scheme a personal server has, and the
 * error for a wrong guess is the setup window's own warning, not a dead app.
 */
export function parseOrigin(raw: string): Origin {
  const trimmed = raw.trim()
  if (trimmed === '') throw new OriginError({ kind: 'empty' })

  /* Parse first: `javascript:alert(1)` is a valid URL, and prefixing it with
  `https://` would fail as a typo instead of naming the danger. The one
  ambiguity is `host:port`, which also parses — as the scheme `host` and the
  path `port` — so a scheme without `://`, with a numeric "path" and a
  host-shaped name is a host that lost its scheme. `mailto:1234` is not: the
  token before the colon has to look like a host, which is why a single-label
  name (`nas:8787`) needs its scheme written out. */
  let url: URL
  try {
    url = new URL(trimmed)
  } catch {
    /* it declared a scheme and did not parse: prefixing it would turn
    `https://` into the host `https` and invent a path */
    if (trimmed.includes('://')) {
      /* a scheme and a port out of range is the owner's number, not an
         unreadable address — the URL parser throws before it can say which
         (ADR-0069) */
      const written = /:\/\/[^/?#]*:(\d+)(?:[/?#]|$)/.exec(trimmed)?.[1]
      if (written !== undefined && (Number(written) < 1 || Number(written) > 65535)) {
        throw new OriginError({ kind: 'port' })
      }
      throw new OriginError({ kind: 'unparsable' })
    }
    url = withDefaultScheme(trimmed)
  }

  /* the same question for a `host:port` that parsed as a scheme: `nas:70000`
     is a port, and the sentence has to be about the port */
  if (!isWebScheme(url) && /^[0-9]+$/.test(url.pathname.replace(/^\//, ''))) {
    const written = Number(url.pathname.replace(/^\//, ''))
    if (!trimmed.includes('://') && (written < 1 || written > 65535)) {
      throw new OriginError({ kind: 'port' })
    }
  }

  if (!isWebScheme(url)) {
    const scheme = schemeOf(url)
    const hostShaped = scheme === 'localhost' || scheme.includes('.')
    const portShaped =
      !trimmed.includes('://') && url.pathname !== '' && /^[0-9]+$/.test(url.pathname)
    if (hostShaped && portShaped) {
      url = withDefaultScheme(trimmed)
    } else {
      throw new OriginError({ kind: 'unsupported-scheme', scheme })
    }
  }

  /* `https://library.example.` is the same name and a different string: a
  server that canonicalises the dot away would then be another origin, and
  every same-origin rule in the shell would refuse it. `hostname` and not
  `host`: the latter would take the port with it. */
  const bare = url.hostname.replace(/\.$/, '')
  if (bare !== url.hostname && bare !== '') {
    try {
      url.hostname = bare
    } catch {
      throw new OriginError({ kind: 'unparsable' })
    }
  }

  if (!isWebScheme(url)) {
    throw new OriginError({ kind: 'unsupported-scheme', scheme: schemeOf(url) })
  }
  /* `new URL('http://host:0')` parses with port `0`, which is outside the
     range the refusal states (ADR-0069) */
  if (url.port === '0') throw new OriginError({ kind: 'port' })
  if (url.hostname === '') throw new OriginError({ kind: 'no-host' })
  if (url.username !== '' || url.password !== '') throw new OriginError({ kind: 'credentials' })
  /* a query or a fragment the URL parser kept is a page, not an origin. An
     empty `?` or `#` serialises to `''` here and is harmless: it names the
     same root the app is going to load. */
  if (url.search !== '') throw new OriginError({ kind: 'query' })
  if (url.hash !== '') throw new OriginError({ kind: 'fragment' })
  if (url.pathname !== '/') throw new OriginError({ kind: 'sub-path', path: url.pathname })

  return {
    /* `origin` is the ASCII serialisation: scheme, host and non-default port,
       no trailing slash — exactly what the file stores and the screen shows */
    address: url.origin,
    href: url.href,
    hostname: url.hostname,
  }
}

/** Where the address in force came from, so the setup window can say it. */
export type Source = 'environment' | 'saved'

type StoredConfig = { version: number; server: string }

/** The file is a boundary: it can be edited by hand, so its shape is checked. */
function isStoredConfig(value: unknown): value is StoredConfig {
  if (typeof value !== 'object' || value === null) return false
  const stored = value as { version?: unknown; server?: unknown }
  return typeof stored.version === 'number' && typeof stored.server === 'string'
}

/**
 * Reads the saved address.
 *
 * An absent, unreadable, foreign or malformed file is **no answer**, not a
 * failure: the setup window opens with an empty field, which the owner can
 * recover from. Refusing to boot is not recovery.
 */
export function load(path: string): Origin | null {
  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return null
  }

  let stored: unknown
  try {
    stored = JSON.parse(raw)
  } catch {
    return null
  }

  /* the version is not decoration: a future release may store more than an
     address, and this build must not read its half */
  if (!isStoredConfig(stored) || stored.version !== CONFIG_VERSION) return null

  try {
    return parseOrigin(stored.server)
  } catch {
    return null
  }
}

/**
 * Writes the address beside the target and renames it into place: a crash
 * mid-write must not cost the owner the only thing the app remembers.
 */
export async function save(path: string, origin: Origin): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  const body = JSON.stringify({ version: CONFIG_VERSION, server: origin.address }, null, 2)
  /* the staged name is derived, not stored: a leftover from a crash is
     overwritten by the next save, and nothing reads it back */
  const staged = `${path}.tmp`

  const file = await open(staged, 'w')
  try {
    await file.writeFile(body)
    /* a rename is atomic for a reader, not for a power cut: the block has to be
    on the disk before the name points at it */
    await file.sync()
  } finally {
    await file.close()
  }

  await rename(staged, path)
  await syncDirectory(dirname(path))
}

/**
 * The rename lives in the directory, which needs the same courtesy as the file.
 * A directory that cannot be opened or synced is not a reason to fail a save
 * that already landed; POSIX does not promise this on every filesystem.
 */
async function syncDirectory(path: string): Promise<void> {
  let dir: FileHandle
  try {
    dir = await open(path, 'r')
  } catch {
    return
  }
  try {
    await dir.sync()
  } catch {
    /* nothing to recover: the file is in place and readable already */
  } finally {
    await dir.close().catch(() => {})
  }
}

/** What the shell should do at boot. */
export type Resolution =
  | { kind: 'ready'; origin: Origin; source: Source }
  | { kind: 'missing' }
  /**
   * `LIBRARY_URL` was set but is not an origin. Reported, never swallowed: a
   * developer who mistypes it should see the message, not a mystery.
   */
  | { kind: 'invalid-override'; message: string }

/**
 * `LIBRARY_URL` wins over the file; an invalid override does not fall back,
 * because opening someone else's address while a typo sits in the environment
 * is how a debugging session becomes a data-entry mistake.
 */
export function resolve(env: string | undefined, path: string): Resolution {
  const raw = env?.trim() ?? ''
  if (raw !== '') {
    try {
      return { kind: 'ready', origin: parseOrigin(raw), source: 'environment' }
    } catch (error) {
      /* a refusal carries a sentence for the screen; anything else is a bug
         and must not be dressed up as one */
      if (error instanceof OriginError) {
        return { kind: 'invalid-override', message: error.message() }
      }
      throw error
    }
  }

  const saved = load(path)
  return saved ? { kind: 'ready', origin: saved, source: 'saved' } : { kind: 'missing' }
}
