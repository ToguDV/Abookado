/*
 * `mintId()` is the v4 UUID an annotation is created with (ADR-0037).
 *
 * The id is the client's, not the server's: a highlight made with no network
 * needs an identity before it can be sent, and the server stores the first one
 * it sees, so a replayed queue entry lands on the same row instead of making a
 * second annotation. `expo-crypto` reads the platform's cryptographic random
 * source — the same one the web client's `crypto.randomUUID` uses.
 */
import { randomUUID } from 'expo-crypto'

const V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function mintId(): string {
  const id = randomUUID().toLowerCase()
  if (!V4.test(id)) throw new Error('expo-crypto returned something that is not a v4 UUID')
  return id
}
