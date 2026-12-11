/*
 * Which server the phone talks to.
 *
 * Ported from `electron/config.ts`, with two differences the form factor asks
 * for: a bare host gets `http://`, because a personal library on a LAN is what
 * the address usually is, and that bare host also gets the API's own port
 * `8787` — writing no scheme means "the LAN box behind the router", which is
 * this server's default. A scheme that **was** written is taken at its word,
 * port included: `http://library.vpn` is port 80 and `https://library.vpn` is
 * 443, because a reverse proxy in front of the VPS is the other half of the
 * same deployment (ADR-0049, amended by ADR-0070).
 *
 * The rules are the shell's, and for the same reasons:
 *
 * - **http or https, and nothing else.** `file:`, `javascript:` or `data:` in a
 *   client that holds a device token is an exfiltration path, not a typo.
 * - **The origin root.** Every route the client asks for is absolute
 *   (`/api/books`), so a library under a sub-path would half-work: it is
 *   refused with a sentence that says why.
 * - **No credentials in the address.** The bearer token is the door.
 *
 * Nothing here imports React Native: the rules are testable with plain Node,
 * and the sign-in form asks them before it makes a request.
 */
import { composeAddress as composeWithScheme, splitAddress as splitCanonical } from '../../shared/serverAddress.ts'

/**
 * The API's port, and the one a **bare** host means: `192.168.1.10` is
 * `http://192.168.1.10:8787`. A written scheme keeps its own port.
 */
export const DEFAULT_HTTP_PORT = 8787

/** A validated server: no trailing slash, no default port, no sub-path. */
export type ServerAddress = {
  /** `http://192.168.1.10:8787` — what the app stores and Settings prints. */
  readonly address: string
  /** The same origin with the `/` path a request is built from. */
  readonly href: string
  /** Just the host, for a title: `Library — 192.168.1.10`. */
  readonly hostname: string
}

/** Why an address was refused. Each kind has one sentence, in `message()`. */
export type AddressRefusal =
  | 'empty'
  | 'spaces'
  | 'unparsable'
  | 'no-host'
  | 'unsupported-scheme'
  | 'credentials'
  | 'query'
  | 'fragment'
  | 'sub-path'
  | 'port'

export class BaseUrlError extends Error {
  readonly reason: AddressRefusal
  /** The scheme or the sub-path the sentence names, when it names one. */
  readonly detail: string | null

  constructor(reason: AddressRefusal, detail: string | null = null) {
    super(reason)
    this.name = 'BaseUrlError'
    this.reason = reason
    this.detail = detail
  }

  /** The sentence a form shows verbatim. */
  messageFor(): string {
    switch (this.reason) {
      case 'empty':
        return 'Enter the address of your library, for example 192.168.1.10:8787.'
      case 'spaces':
        return 'An address cannot contain spaces.'
      case 'unparsable':
        return 'That is not an address I can read. Write it as a host and a port, like 192.168.1.10:8787.'
      case 'no-host':
        return 'That address has no host.'
      case 'unsupported-scheme':
        return `Only http and https reach a library; "${this.detail ?? 'that'}:" cannot. Point the app at your server's own address.`
      case 'credentials':
        return 'An address that carries a user and a password is refused. Sign in on the sign-in screen instead.'
      case 'query':
        return 'Drop the query string: the address is the server, not a page.'
      case 'fragment':
        return 'Drop the #fragment: the address is the server, not a page.'
      case 'sub-path':
        return `The library has to be served at the root of its address: "${this.detail ?? ''}" is a sub-path. Point at the host, not at a folder.`
      case 'port':
        return 'A port has to be a number between 1 and 65535.'
    }
  }

  toString(): string {
    return this.messageFor()
  }
}

/** `host:8787` parses as the scheme `host`; the form does not mean that. */
const HOST_AND_PORT = /^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?:\d{1,5}\/?$/i
const EXPLICIT_SCHEME = /^[a-z][a-z0-9+.-]*:/i
const SCHEME = /^([a-z][a-z0-9+.-]*):\/\//i

function schemeOf(value: string): string {
  return value.slice(0, value.indexOf(':')).toLowerCase()
}

/** The authority as written, which is the only place an explicit port survives. */
function explicitPort(candidate: string): string | null {
  const authority = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(candidate)?.[1]
  if (authority === undefined) return null
  const port = /:(\d+)$/.exec(authority)?.[1]
  return port ?? null
}

/**
 * Parses what the owner typed into a server address.
 *
 * A bare host (`192.168.1.10`, `library.example:9000`) gets `http://`; anything
 * that declares a scheme is taken at its word and refused when it is not http
 * or https.
 */
export function validateBaseUrl(raw: string): { server: ServerAddress } | { error: BaseUrlError } {
  const trimmed = raw.trim()
  if (trimmed === '') return { error: new BaseUrlError('empty') }
  if (/\s/.test(trimmed)) return { error: new BaseUrlError('spaces') }

  const declared = EXPLICIT_SCHEME.test(trimmed) && !HOST_AND_PORT.test(trimmed)
  if (declared && !SCHEME.test(trimmed)) {
    /* `javascript:alert(1)`, `file:/etc/passwd`: a scheme with no `//` */
    return { error: new BaseUrlError('unsupported-scheme', schemeOf(trimmed)) }
  }

  const candidate = SCHEME.test(trimmed) ? trimmed : `http://${trimmed}`

  /* A port out of range is the owner's number, not an unreadable address: the
     URL parser throws on it, so it is answered here, before parsing, with the
     sentence the port field shows under itself (ADR-0069). */
  const written = explicitPort(candidate)
  if (written !== null && (Number(written) < 1 || Number(written) > 65535)) {
    return { error: new BaseUrlError('port') }
  }

  let url: URL
  try {
    url = new URL(candidate)
  } catch {
    return { error: new BaseUrlError('unparsable') }
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { error: new BaseUrlError('unsupported-scheme', schemeOf(candidate)) }
  }

  /* a trailing dot is the same name and a different origin */
  const bare = url.hostname.replace(/\.$/, '')
  if (bare !== url.hostname && bare !== '') {
    try {
      url.hostname = bare
    } catch {
      return { error: new BaseUrlError('unparsable') }
    }
  }

  if (url.hostname === '') return { error: new BaseUrlError('no-host') }
  if (url.username !== '' || url.password !== '') return { error: new BaseUrlError('credentials') }
  if (url.search !== '') return { error: new BaseUrlError('query') }
  if (url.hash !== '') return { error: new BaseUrlError('fragment') }
  if (url.pathname !== '/') return { error: new BaseUrlError('sub-path', url.pathname) }

  /* No port written: a **bare** host is the LAN box behind the router, so it
     gets the API's own 8787. A scheme that was written is taken at its word —
     `http://library.vpn` is port 80, and a proxy in front of the VPS keeps 443
     (ADR-0049, amended by ADR-0070). */
  if (written === null && url.protocol === 'http:' && !SCHEME.test(trimmed)) {
    url.port = String(DEFAULT_HTTP_PORT)
  }

  /* `origin` is the ASCII serialisation: scheme, host and non-default port,
     no trailing slash, no credentials, no path — what Settings prints */
  const address = url.origin

  return {
    server: {
      address,
      href: `${address}/`,
      hostname: url.hostname,
    },
  }
}

/**
 * The address and the port, as the setup form holds them.
 *
 * The port is its own field because it is the one part of an address that is
 * the owner's deployment and not the owner's domain: a box behind a proxy
 * answers on 443, this API answers on 8787, a container published on 8080
 * answers on 8080. The shape is the one the desktop shell asks for too
 * (`shared/serverAddress.ts`, ADR-0069) — the phone forks the scheme, not the
 * fields.
 */
export function splitAddress(raw: string): { host: string; port: string } {
  const result = validateBaseUrl(raw)
  /* an address that does not parse is the field's own text, untouched: a form
     that rewrites what it could not read loses what the owner typed */
  if ('error' in result) return { host: raw.trim(), port: '' }
  return splitCanonical(result.server.address)
}

/**
 * The one address the rules above see, built from the two fields.
 *
 * An empty port leaves the host to decide, exactly as a single field always
 * did: `http` gets 8787, `https` keeps 443. A port written into the host is
 * kept too — the field is an override, not the only way in.
 */
export function composeAddress(host: string, port: string): string {
  return composeWithScheme(host, port, 'http')
}

/** The same rules, as a string a stored address can be compared against. */
export function normalizeBaseUrl(raw: string): string {
  const result = validateBaseUrl(raw)
  if ('error' in result) throw result.error
  return result.server.address
}
