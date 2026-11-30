/**
 * The id of a new annotation, minted where the annotation is created because a
 * highlight may be made with no network (ADR-0037).
 *
 * `crypto.randomUUID` needs a secure context; `crypto.getRandomValues` does
 * not, so the fallback keeps the reader working on a plain-HTTP LAN address,
 * which is exactly where the service worker and the offline story are also
 * absent.
 */
export function mintId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()

  const bytes = crypto.getRandomValues(new Uint8Array(16))
  /* version 4, variant 10xx, the same shape `randomUUID` returns */
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80

  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}
