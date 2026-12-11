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
 * The range an Android selection points at, found in the section's document.
 * The selected text is the identity both engines agree on; the locator's
 * `before`/`after` disambiguate a phrase that repeats. When the text is not
 * found the row is listed and not painted — a highlight on the wrong sentence
 * would be worse than no highlight.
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

  /* Normalize the concatenation, not the pieces: a `before` that ends in a
   * space would otherwise lose the space between it and the passage */
  const withContext = normalize(`${locator.text?.before ?? ''}${highlight}`).text

  let startInNormalized = normalized.text.indexOf(withContext)
  if (startInNormalized !== -1) {
    startInNormalized += withContext.length - needle.length
  } else {
    startInNormalized = normalized.text.indexOf(needle)
  }
  if (startInNormalized === -1) return null

  const rawStart = normalized.map[startInNormalized]
  const rawEndIndex = normalized.map[startInNormalized + needle.length - 1]
  if (rawStart === undefined || rawEndIndex === undefined) return null

  return rangeAt(entries, rawStart, rawEndIndex + 1)
}
