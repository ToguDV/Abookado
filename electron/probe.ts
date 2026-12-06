/*
 * The address probe: one request to a candidate server, and a sentence either
 * way.
 *
 * The setup screen cannot open a window on a guess — the library window loads
 * the owner's origin as remote content, so a wrong address is a blank window
 * with no way back. `/api/health` is the one route a library answers without a
 * session, which makes it the cheapest thing to ask: one GET, no cookies, no
 * retry.
 *
 * Nothing here touches Electron: the shell process calls it, and a test starts
 * real servers on 127.0.0.1 to check what it says. That is the point of
 * keeping it out of `main.ts` — the rules are the part worth testing.
 */

import type { Probe } from '../shared/desktop.ts'
import { parseOrigin, type OriginError } from './config.ts'

/** A health check answers a JSON object; anything larger is not one. */
export const MAX_HEALTH_BYTES = 64 * 1024

/**
 * Six seconds is a LAN box under load, not a promise. Past it the address is
 * reported as unreachable: a setup screen that hangs reads exactly like an app
 * that is broken.
 */
const TIMEOUT_MS = 6000

/** `LibraryDesktop/<version>`, so a server's log names the client that asked. */
const USER_AGENT = 'LibraryDesktop'

/** The sentence for a 200 that is not the library's health check. */
const NOT_LIBRARY =
  "Something answered, but not the library's health check. This address is another server."

/**
 * Asks a candidate address whether a library answers on it.
 *
 * A thrown `Error` is "that is not an address"; a resolved
 * `reachable: false` is "I asked and it did not answer like a library". The
 * setup screen lets the owner through the second one on purpose: a saved book
 * still opens while the server is down, and the worker is what makes that
 * possible (ADR-0031).
 */
export async function probeServer(raw: string, version = '0.1.0'): Promise<Probe> {
  const origin = canonicalOrigin(raw)
  return probe(origin, version)
}

/**
 * The origin as `config.ts` spells it: no trailing slash, no default port, so
 * the address reported back is the one a window will then navigate to.
 */
function canonicalOrigin(raw: string): string {
  try {
    return parseOrigin(raw).address
  } catch (error) {
    /* The Rust command answered `Err`, not `Probe`: there is nothing to ask
     * about a string that is not an address, and the setup screen prints this
     * sentence in the field instead of a reachability verdict. `OriginError`
     * is not an `Error` — its sentence is a method — so it is unwrapped here,
     * where the renderer's contract is a thrown `Error`. */
    throw new Error((error as OriginError).message())
  }
}

async function probe(origin: string, version: string): Promise<Probe> {
  const endpoint = `${origin}/api/health`

  /*
   * One request per address the owner tries: a kept-alive agent buys nothing
   * here and would outlive the window that asked it.
   *
   * `redirect: 'manual'` is deliberate, and measured against a real server:
   * Node's fetch hands back the 302 with its `Location` header readable. The
   * opaque response that makes `manual` useless in a browser is a browser
   * rule, and this code runs in the main process. Following a redirect would
   * let any address aim this request at a third one, so it is reported
   * instead.
   */
  let response: Response
  try {
    response = await fetch(endpoint, {
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        accept: 'application/json',
        'user-agent': `${USER_AGENT}/${version}`,
      },
    })
  } catch (error) {
    /* "fetch failed" is the only thing undici prints; the sentence the owner
     * needs is on the cause, which is why `networkMessage` digs for it. */
    return unreachable(origin, null, networkMessage(error))
  }

  const status = response.status

  if (status >= 300 && status < 400) {
    const location = response.headers.get('location')
    await discard(response)
    return unreachable(
      origin,
      status,
      location === null
        ? 'It answers with a redirect. Use the address it sends you to.'
        : `It answers with a redirect to ${location}. Use that address instead.`,
    )
  }

  if (!response.ok) {
    await discard(response)
    /* The number, not the wire's reason phrase: a server writes that phrase
     * itself, and it would put text of its choosing in the setup screen. */
    return unreachable(
      origin,
      status,
      `The server answered ${status}. A library answers /api/health, so this address is not one.`,
    )
  }

  /*
   * Read with a ceiling: a server that is not a library must not be able to
   * stream into this process's memory. The body arrives chunk by chunk, so the
   * check is against the running total and the socket is dropped as soon as
   * the total passes.
   */
  const reader = response.body?.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  if (reader) {
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > MAX_HEALTH_BYTES) {
          await reader.cancel()
          return unreachable(
            origin,
            status,
            'It answered with more than a health check. This address is another server.',
          )
        }
        chunks.push(value)
      }
    } catch (error) {
      /* A body that dies mid-stream is still "it did not answer like a
       * library", and it is reported the way any other failed request is. */
      return unreachable(origin, status, networkMessage(error))
    }
  }

  const body = new TextDecoder().decode(concat(chunks, total))
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return unreachable(origin, status, NOT_LIBRARY)
  }

  /* `ok: "true"`, `ok: 1` and a bare `true` are not the library: the route
   * answers `{"ok":true}`, and anything looser would accept a health endpoint
   * of some other product that happens to share the path. */
  if (typeof parsed === 'object' && parsed !== null && 'ok' in parsed && parsed.ok === true) {
    return { url: origin, reachable: true, status, message: 'The library answered.' }
  }

  return unreachable(origin, status, NOT_LIBRARY)
}

function unreachable(origin: string, status: number | null, message: string): Probe {
  return { url: origin, reachable: false, status, message }
}

/** Ends a response whose body is not going to be read, so the socket closes. */
async function discard(response: Response): Promise<void> {
  await response.body?.cancel().catch(() => {})
}

function concat(chunks: Uint8Array[], total: number): Uint8Array {
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

/**
 * The three sentences of the Rust `network_message`, in the same order: the
 * setup screen prints them verbatim, so a timeout and an unreachable host must
 * not read alike — the first is worth retrying, the second usually a typo.
 */
function networkMessage(error: unknown): string {
  if (errorName(error) === 'TimeoutError') {
    return 'The server did not answer within 6 seconds.'
  }
  if (isConnectFailure(error)) {
    return 'Could not reach that address — check the host, the port and the certificate.'
  }
  return `The request failed: ${describe(error)}`
}

/**
 * `AbortSignal.timeout` rejects with a `TimeoutError`, and undici reports its
 * own connect timeout as a cause with this code; both mean the same thing to
 * the owner.
 */
function errorName(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'name' in error
    ? String(error.name)
    : undefined
}

function cause(error: unknown): unknown {
  return typeof error === 'object' && error !== null && 'cause' in error ? error.cause : undefined
}

function causeCode(error: unknown): string | undefined {
  const inner = cause(error)
  if (typeof inner === 'object' && inner !== null && 'code' in inner && inner.code !== undefined) {
    return String(inner.code)
  }
  return undefined
}

/**
 * The failures that are "the address did not answer at all", which is what the
 * Rust `is_connect` covers: DNS, a closed port, a routing mistake, a
 * certificate the machine will not accept. The list is explicit rather than
 * "any cause with a code", because a connection that dies mid-body is a
 * different sentence and the generic one names it.
 */
const CONNECT_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPROTO',
  'ETIMEDOUT',
  'CERT_HAS_EXPIRED',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'ERR_TLS_CERT_ALTNAME_INVALID',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_DESTROYED',
])

function isConnectFailure(error: unknown): boolean {
  const code = causeCode(error)
  return code !== undefined && CONNECT_CODES.has(code)
}

/** What to print after "The request failed: ", without the `TypeError` prefix. */
function describe(error: unknown): string {
  const inner = cause(error)
  if (inner instanceof Error) {
    const code = causeCode(error)
    return code === undefined ? inner.message : `${code} ${inner.message}`
  }
  return error instanceof Error ? error.message : String(error)
}
