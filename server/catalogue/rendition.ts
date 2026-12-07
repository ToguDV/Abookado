/**
 * The jacket at the size a box draws it (ADR-0053).
 *
 * `server/import/cover.ts` keeps a stored jacket inside the range a browser can
 * reduce; this file keeps the client out of the reduction altogether. The shelf
 * paints a jacket 117–141 CSS px wide, the drawer 128, the edit form 80 — at a
 * device pixel ratio of one to three, 80 to 448 device px. A rendition is the
 * stored bytes through Lanczos and an unsharp mask *at that size*, so the paint
 * is a copy instead of a nine-fold reduction, and the title of a jacket keeps
 * its edges on a compositor with no GPU (ADR-0052 measured what it does
 * otherwise).
 *
 * Rendering is a derivative, not a decision: the widths are `COVER_WIDTHS` and
 * nothing else, the bytes are memoised and never written, and a jacket sharp
 * cannot read is not an error — the route answers with the stored file, which is
 * what the shelf would have drawn anyway.
 */
import { readFile } from 'node:fs/promises'
import type { CoverWidth } from '../../shared/books.ts'
import { renderCover } from '../import/cover.ts'
import { absolutePath, type Storage } from './storage.ts'

/** Bytes and the type they actually are: a jacket inside the ladder keeps its own. */
export type Rendition = { data: Buffer; mime: string }

/**
 * The tag a rendition answers with.
 *
 * The stored jacket's tag plus the width, because a `304` must only ever answer
 * for bytes the client already holds: the 192 px rendition and the 1200 px file
 * are the same book, the same version and different pictures.
 */
export function coverEtag(tag: string, width?: CoverWidth): string {
  return `"${tag}${width === undefined ? '' : `-w${width}`}"`
}

/**
 * How many rendered jackets stay in memory.
 *
 * A shelf page names at most a few dozen covers and a rendition is 5–30 kB, so
 * the ceiling is a couple of megabytes — a derivative of files already on disk,
 * never a second library. Reaching it evicts the jacket painted longest ago.
 */
const CACHE_MAX = 128

/** Insertion order is the eviction order, so a hit is reinserted at the tail. */
const cache = new Map<string, Buffer>()

/**
 * The jacket at `width`, from the memo when it is already there.
 *
 * `null` means "serve the file": the cover is gone from disk, or it did not
 * decode, or the stored picture is already narrower than the width asked for
 * (`renderCover` refuses to enlarge, and its answer is the file itself).
 */
export async function coverRendition(
  storage: Storage,
  cover: { path: string; mime: string; tag: string },
  width: CoverWidth,
): Promise<Rendition | null> {
  const key = `${cover.tag}#${width}`
  const hit = cache.get(key)
  if (hit) {
    cache.delete(key)
    cache.set(key, hit)
    return { data: hit, mime: 'image/jpeg' }
  }

  let source: Buffer
  try {
    source = await readFile(absolutePath(storage, cover.path))
  } catch {
    return null
  }

  const rendered = await renderCover(source, width)
  if (!rendered) return null
  /* not ours: the stored bytes are already small enough, and holding a copy of
     a file the read costs nothing to repeat would fill the ceiling with it */
  if (rendered === source) return { data: source, mime: cover.mime }

  if (cache.size >= CACHE_MAX) {
    const oldest = cache.keys().next()
    if (!oldest.done) cache.delete(oldest.value)
  }
  cache.set(key, rendered)
  return { data: rendered, mime: 'image/jpeg' }
}
