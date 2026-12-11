/*
 * A server address, split into the two fields a form asks for.
 *
 * Each client has its own rules for what an address may be — `electron/config.ts`
 * and `mobile/lib/config.ts` — and they differ on purpose: a bare host becomes
 * `https` on the desktop and `http` on the phone, because a LAN box is what the
 * phone usually points at (ADR-0049). What they must not differ on is the
 * *shape* of the answer, because both forms ask the same two questions and both
 * clients store the result the same way (ADR-0069).
 *
 * Nothing here imports a file system, a DOM or a framework: the desktop screen
 * and the shell process both import it, and so does the phone.
 */

/** What the address field and the port field hold. */
export type AddressParts = {
  /** The canonical address without its port: `https://library.example`. */
  readonly host: string
  /** The written port, or `''` when the address did not name one. */
  readonly port: string
}

/** A written scheme: what tells an address from a bare host. */
const SCHEME_AT_START = /^[a-z][a-z0-9+.-]*:\/\//i

/**
 * Splits an address **that has already been validated** by the caller's own
 * rules, so the port returned is the one that will actually be dialled and not
 * the one that was written: `https://library.example:443` is `443` in the URL
 * parser's eyes only until it is canonicalised, and callers here pass the
 * canonical form.
 *
 * An address with no port keeps the whole thing as its host, which is what
 * makes an empty port field mean "let the address decide".
 */
export function splitAddress(canonical: string): AddressParts {
  const written = /:(\d{1,5})$/.exec(canonical)
  if (written === null) return { host: canonical, port: '' }
  return { host: canonical.slice(0, written.index), port: written[1] }
}

/**
 * The one address each client's parser sees, built from the two fields.
 *
 * An empty port leaves the host to decide, exactly as a single address field
 * always did. A port written into the host survives as well: the field is an
 * override, not the only way in.
 *
 * `scheme` is the client's own default for a host that names none, and it is
 * made explicit when a port is appended — `nas:8787` parses as the scheme `nas`
 * and the path `8787`, and a port typed into its own field is not that
 * ambiguity.
 */
export function composeAddress(
  host: string,
  port: string,
  scheme: 'http' | 'https',
): string {
  const target = host.trim().replace(/\/+$/, '')
  const digits = port.trim()
  if (digits === '') return target

  const qualified = SCHEME_AT_START.test(target) ? target : `${scheme}://${target}`
  return `${qualified}:${digits}`
}
