/**
 * Readium locators as the Android client stores them, read by the web reader.
 *
 * The two engines do not share a position value (ADR-0066): Android writes a
 * locator as JSON into `cfi` and sets `dialect: 'locator'`, while foliate
 * writes a CFI. The web cannot paint a locator, but it can list it, and the
 * locator carries enough to take the reader near it: the resource's `href`
 * and, for a whole-book jump, `locations.totalProgression`.
 *
 * This file is pure: no DOM, no engine import, so the screen can parse a row
 * before it decides what the panel and the jump may do with it.
 */

export type ReadiumLocator = {
  href: string
  type?: string
  title?: string
  locations?: {
    progression?: number
    position?: number
    totalProgression?: number
  }
  text?: {
    before?: string
    highlight?: string
    after?: string
  }
}

/** The locator behind an Android annotation, or `null` for any other string. */
export function parseReadiumLocator(raw: string): ReadiumLocator | null {
  try {
    const parsed = JSON.parse(raw) as Partial<ReadiumLocator>
    if (typeof parsed.href !== 'string' || parsed.href.length === 0) return null
    if (parsed.type !== undefined && typeof parsed.type !== 'string') return null
    if (parsed.locations !== undefined && typeof parsed.locations !== 'object') return null
    return parsed as ReadiumLocator
  } catch {
    return null
  }
}

/**
 * A whole-book fraction, when the locator carries one. `locations.progression`
 * is deliberately not used: it is a fraction of the resource, not of the
 * book, and jumping to it would land in the wrong chapter.
 */
export function locatorTotalFraction(locator: ReadiumLocator): number | null {
  const total = locator.locations?.totalProgression
  if (typeof total !== 'number' || !Number.isFinite(total)) return null
  return Math.min(1, Math.max(0, total))
}

/** The href without its fragment, decoded the way the zip stores it. */
function bookHref(href: string): string {
  const clean = href.split('#')[0] ?? ''
  try {
    return decodeURI(clean).replace(/^\.?\//, '')
  } catch {
    return clean.replace(/^\.?\//, '')
  }
}

/**
 * The spine index a Readium href names. Readium and foliate do not agree on
 * how much of the path is written (one is relative to the package, the other
 * to the zip root), so an exact match is tried first and a suffix match after
 * it. `-1` means this book has no such resource.
 */
export function locatorSectionIndex(ids: readonly string[], href: string): number {
  const wanted = bookHref(href)
  if (wanted.length === 0) return -1

  const exact = ids.findIndex((id) => bookHref(id) === wanted)
  if (exact !== -1) return exact

  return ids.findIndex((id) => {
    const candidate = bookHref(id)
    return candidate.endsWith(`/${wanted}`) || wanted.endsWith(`/${candidate}`)
  })
}

/** A section and a place inside it, the shape the renderer's `goTo` takes. */
export type LocatorResume = { index: number; anchor: number }

/**
 * Where a saved locator reopens: its chapter, then its place inside it.
 *
 * The whole-book `fraction` cannot answer the chapter: the two engines weigh a
 * spine section on different scales, Readium by a resource's stored
 * (compressed) length and foliate by its uncompressed size, so the same number
 * names a different section (ADR-0084). What crosses intact is the locator's
 * own material — the `href` of the resource it sits in, which
 * `locatorSectionIndex` matches against this book's spine, and
 * `locations.progression`, a fraction of *that resource* (ADR-0086).
 *
 * `chapterFraction` is the same place written beside the position instead of
 * inside it (`shared/reader.ts`, ADR-0089), and answers when the locator itself
 * carries no progression — a row from a reader that had the place and not the
 * locator. Neither is required: a row with none opens its chapter at the start.
 *
 * An href this book does not have falls back to `section`, the spine ordinal
 * both engines agree on; `null` means nothing here can place the row, and the
 * caller keeps whatever it had before (the fraction).
 */
export function locatorResumeTarget(
  locator: ReadiumLocator,
  ids: readonly string[],
  section: number,
  chapterFraction?: number,
): LocatorResume | null {
  /* the resource names the chapter; an ordinal is only the fallback, for a row
   * whose href this book no longer has. A row whose ordinal names no section
   * either places nothing, and the caller keeps its fraction */
  const matched = locatorSectionIndex(ids, locator.href)
  const fallback =
    Number.isInteger(section) && section >= 0 && section < ids.length ? section : -1
  const index = matched !== -1 ? matched : fallback
  if (index < 0) return null

  /* a fraction of the resource, which is exactly what the renderer's anchor
   * takes; the locator's own first, then the row's, then the start of the
   * chapter */
  const progression = locator.locations?.progression
  const anchor =
    typeof progression === 'number' && Number.isFinite(progression)
      ? Math.min(1, Math.max(0, progression))
      : typeof chapterFraction === 'number' && Number.isFinite(chapterFraction)
        ? Math.min(1, Math.max(0, chapterFraction))
        : 0

  return { index, anchor }
}

type TextEntry = { node: Text; start: number }

/** Collapse whitespace, keeping a map from every output char to its source. */
function normalize(text: string): { text: string; map: number[] } {
  let out = ''
  const map: number[] = []
  let spaced = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? ''
    if (/\s/.test(char)) {
      if (spaced || out.length === 0) continue
      out += ' '
      map.push(index)
      spaced = true
      continue
    }
    out += char
    map.push(index)
    spaced = false
  }
  /* a trailing space is never part of a match */
  while (out.endsWith(' ')) {
    out = out.slice(0, -1)
    map.pop()
  }
  return { text: out, map }
}

function entryAt(entries: TextEntry[], offset: number): TextEntry | undefined {
  let found: TextEntry | undefined
  for (const entry of entries) {
    if (entry.start > offset) break
    found = entry
  }
  return found
}

function rangeAt(entries: TextEntry[], start: number, end: number): Range | null {
  if (end <= start) return null
  const first = entryAt(entries, start)
  const last = entryAt(entries, end)
  if (!first || !last) return null

  const doc = first.node.ownerDocument
  if (!doc) return null
  const range = doc.createRange()
  range.setStart(first.node, Math.max(0, Math.min(start - first.start, first.node.length)))
  range.setEnd(last.node, Math.max(0, Math.min(end - last.start, last.node.length)))
  return range
}

/**
 * Does the document text just before `start` end the way `before` does? The
 * context and the document were normalized apart, so the whitespace the
 * document has at the seam was dropped from the context's end: the match is
 * tried hard against the passage and once more over that one space.
 */
function matchesBefore(text: string, start: number, before: string): boolean {
  if (start >= before.length && text.slice(start - before.length, start) === before) {
    return true
  }
  const tight = start - 1
  return (
    text[tight] === ' ' &&
    tight >= before.length &&
    text.slice(tight - before.length, tight) === before
  )
}

/** The same seam on the other side: an `after` that began on a space lost it. */
function matchesAfter(text: string, end: number, after: string): boolean {
  if (text.startsWith(after, end)) return true
  return text[end] === ' ' && text.startsWith(after, end + 1)
}

/**
 * The occurrence the locator's context picks, or `null` when it picks none.
 * A selection locator carries a short slice of the text before and after the
 * passage; the tightest context that matches anything decides, and a tie is an
 * honest miss: loosening it only adds candidates, and the first hit of a
 * repeating phrase is not the passage the owner marked (ADR-0076).
 */
function chooseStart(
  text: string,
  starts: readonly number[],
  span: number,
  before: string,
  after: string,
): number | null {
  const tiers: Array<[string, string]> = []
  if (before.length > 0 && after.length > 0) tiers.push([before, after])
  if (before.length > 0) tiers.push([before, ''])
  if (after.length > 0) tiers.push(['', after])

  for (const [head, tail] of tiers) {
    const matches = starts.filter(
      (start) =>
        (head.length === 0 || matchesBefore(text, start, head)) &&
        (tail.length === 0 || matchesAfter(text, start + span, tail)),
    )
    if (matches.length > 1) return null
    if (matches.length === 1) return matches[0] ?? null
  }

  /* no context, or none of it matched: only a passage that occurs once is placed */
  return starts.length === 1 ? (starts[0] ?? null) : null
}

/**
 * The range an Android selection points at, found in the section's document.
 * The selected text is the identity both engines agree on; the locator's
 * `before` and `after` say which occurrence of it is meant. When the text is
 * not found, or it repeats and the context cannot pick one, the row is listed
 * and not painted — a highlight on the wrong sentence would be worse than no
 * highlight (ADR-0072, ADR-0076).
 */
export function locateTextRange(doc: Document, locator: ReadiumLocator): Range | null {
  const highlight = locator.text?.highlight?.trim()
  if (!highlight) return null

  const walker = doc.createTreeWalker(
    doc.documentElement,
    NodeFilter.SHOW_TEXT,
    {
      acceptNode: (node) => {
        const parent = node.parentElement?.localName
        if (parent === 'script' || parent === 'style') return NodeFilter.FILTER_REJECT
        return NodeFilter.FILTER_ACCEPT
      },
    },
  )

  const entries: TextEntry[] = []
  let full = ''
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.nodeValue ?? ''
    entries.push({ node: node as Text, start: full.length })
    full += text
  }
  if (entries.length === 0) return null

  const normalized = normalize(full)
  const needle = normalize(highlight).text
  if (needle.length === 0) return null

  const before = normalize(locator.text?.before ?? '').text
  const after = normalize(locator.text?.after ?? '').text

  const starts: number[] = []
  for (
    let at = normalized.text.indexOf(needle);
    at !== -1;
    at = normalized.text.indexOf(needle, at + 1)
  ) {
    starts.push(at)
  }
  if (starts.length === 0) return null

  const startInNormalized = chooseStart(normalized.text, starts, needle.length, before, after)
  if (startInNormalized === null) return null

  const rawStart = normalized.map[startInNormalized]
  const rawEndIndex = normalized.map[startInNormalized + needle.length - 1]
  if (rawStart === undefined || rawEndIndex === undefined) return null

  return rangeAt(entries, rawStart, rawEndIndex + 1)
}
