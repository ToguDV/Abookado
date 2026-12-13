/*
 * The native reader's pure decisions: no React, no SQLite, no storage, so
 * every rule below can be exercised in plain Node.
 *
 * The dialect here is the locator: this reader's own positions, its own
 * annotations, the rows it writes. A position or annotation whose `dialect`
 * is not `'locator'` was written by the web reader, and only one thing in a
 * CFI means anything here — the spine item it names, which is the chapter
 * both engines call `section` (ADR-0066, ADR-0083). The rest of the string is
 * character offsets inside another engine's layout and is never interpreted.
 * That is enough to list the row, jump to its chapter and paint it: Readium
 * anchors a decoration by its `text.highlight` inside the resource its `href`
 * names, so the chapter and the excerpt are a complete anchor (ADR-0090).
 *
 * Two measured facts about react-native-readium 5.3.0 (Readium 3.3.0)
 * shape this file:
 *
 * - `Preferences.fontSize` is a multiplier (1.0 = 100%, the package's own
 *   `RANGES` say 1.0–3.0), not points. The settings scale the owner sees
 *   is 16–28, so it is stored as written and mapped here (`size / 16`).
 * - A decoration tint reaches Android `Color.parseColor`, which reads
 *   `#AARRGGBB`: the alpha byte goes first, whatever CSS order suggests.
 */
import type {
  Capabilities,
  DecorationGroup,
  Link,
  Locator,
  Preferences,
  SelectionAction,
  SelectionEvent,
} from 'react-native-readium'
import type { BookFormat } from '../../shared/books.ts'
import type {
  AnnotationColor,
  AnnotationKind,
  ReaderAnnotation,
} from '../../shared/reader.ts'
import { formatPercent } from '../components/format.ts'
import { brand, objects } from '../theme/tokens.ts'

/* ---------------------------------------------------------- annotations -- */

/** The highlight colours, in the order the selection menu offers them. */
export const ANNOTATION_COLORS: AnnotationColor[] = ['moss', 'sage', 'sand', 'opal']

/** Annotation colour name -> brand hex (the web reader's mapping). */
export const HIGHLIGHT_HEX: Record<AnnotationColor, string> = {
  moss: brand.axolotl,
  sage: brand.morning,
  sand: brand.vanilla,
  opal: brand.opal,
}

/** The brand hex behind a colour swatch or a decoration tint. */
export function hexForAnnotationColor(color: AnnotationColor): string {
  return HIGHLIGHT_HEX[color] ?? HIGHLIGHT_HEX.moss
}

/**
 * A highlight tint: the brand colour at alpha `59` (about 35%), written
 * alpha-first because that is the order Android's colour parser reads.
 */
export function decorationTint(color: AnnotationColor): string {
  return `#59${hexForAnnotationColor(color).slice(1)}`
}

/** The selection menu: four highlight colours, then a note. */
export const SELECTION_ACTIONS: SelectionAction[] = [
  { id: 'moss', label: 'Moss' },
  { id: 'sage', label: 'Sage' },
  { id: 'sand', label: 'Sand' },
  { id: 'opal', label: 'Opal' },
  { id: 'note', label: 'Note' },
]

/** What a selection action creates; `null` for an id this reader did not offer. */
export function selectionDraftForAction(
  actionId: string,
): { kind: AnnotationKind; color: AnnotationColor } | null {
  if (actionId === 'note') return { kind: 'note', color: 'sand' }
  if ((ANNOTATION_COLORS as string[]).includes(actionId)) {
    return { kind: 'highlight', color: actionId as AnnotationColor }
  }
  return null
}

/** The server caps an excerpt at 4000 characters (`server/reader/routes.ts`). */
export const EXCERPT_MAX_LENGTH = 4000

/** How much of a passage is a search phrase rather than a paragraph. */
const SEARCH_QUERY_MAX_LENGTH = 80

/**
 * The phrase to search for on the way to a row made by the other engine: the
 * opening of its excerpt, cut at a word boundary. Readium searches text, so a
 * sentence lands on the passage itself; a single word matches every page it
 * appears on and is refused, which leaves the chapter the CFI names as the
 * answer instead of a guess.
 */
export function searchQueryForExcerpt(
  excerpt: string | null | undefined,
): string | null {
  const words = (excerpt ?? '').trim().split(/\s+/).filter((word) => word.length > 0)
  const first = words[0] ?? ''
  if (words.length < 2 || first.length > SEARCH_QUERY_MAX_LENGTH) return null

  let query = first
  for (const word of words.slice(1)) {
    if (query.length + 1 + word.length > SEARCH_QUERY_MAX_LENGTH) break
    query = `${query} ${word}`
  }
  return query.length >= 8 ? query : null
}

/** An excerpt trimmed to the route's cap, or `undefined` when there is none. */
export function excerptForSelection(selectedText: string): string | undefined {
  const trimmed = selectedText.slice(0, EXCERPT_MAX_LENGTH)
  return trimmed.length > 0 ? trimmed : undefined
}

/* -------------------------------------------------------------- locators -- */

/** JSON kept in `cfi` by a locator-dialect write, read back; `null` if it is not one. */
export function parseLocator(raw: string): Locator | null {
  try {
    const parsed = JSON.parse(raw) as Partial<Locator>
    if (typeof parsed.href !== 'string' || parsed.href.length === 0) return null
    /* `type` is part of Readium's locator, but the place is what this reader
     * needs to reopen; a row missing it is still a place, not a CFI */
    if (parsed.type !== undefined && typeof parsed.type !== 'string') return null
    return parsed as Locator
  } catch {
    return null
  }
}

/** The locator an annotation points at, or `null` when it is not in this dialect. */
export function locatorForAnnotation(annotation: ReaderAnnotation): Locator | null {
  if (annotation.dialect !== 'locator') return null
  return parseLocator(annotation.cfi)
}

/** The server's ceiling for the `cfi` column (`server/reader/routes.ts`). */
const LOCATOR_MAX_LENGTH = 4096

/** Enough context for the web reader to disambiguate a repeated phrase. */
const LOCATOR_CONTEXT_LENGTH = 200

/** The passage kept for the other engine; the excerpt field may carry more. */
const LOCATOR_HIGHLIGHT_LENGTH = 3000

function cut(value: string | undefined, length: number): string | undefined {
  if (value === undefined) return undefined
  return value.length > length ? value.slice(0, length) : value
}

/**
 * The locator as it goes into the `cfi` column. Readium's selection locator
 * carries the text around the passage; a long paragraph can push the JSON past
 * the route's 4096-character cap and the server would refuse the create — a
 * queued highlight that never lands. The context is capped first, then the
 * before/after pair is dropped, and only a locator that still cannot fit loses
 * its text entirely. The place survives every step.
 */
export function serializeLocator(locator: Locator): string {
  const highlight = cut(locator.text?.highlight, LOCATOR_HIGHLIGHT_LENGTH)
  const before = cut(locator.text?.before, LOCATOR_CONTEXT_LENGTH)
  const after = cut(locator.text?.after, LOCATOR_CONTEXT_LENGTH)

  if (highlight !== undefined) {
    const withContext = JSON.stringify({
      ...locator,
      text: {
        ...(before !== undefined ? { before } : {}),
        highlight,
        ...(after !== undefined ? { after } : {}),
      },
    })
    if (withContext.length <= LOCATOR_MAX_LENGTH) return withContext

    const withHighlight = JSON.stringify({ ...locator, text: { highlight } })
    if (withHighlight.length <= LOCATOR_MAX_LENGTH) return withHighlight
  }

  /* the place is the part that must survive */
  return JSON.stringify({
    href: locator.href,
    type: locator.type,
    ...(locator.locations ? { locations: locator.locations } : {}),
    ...(locator.target !== undefined ? { target: locator.target } : {}),
  })
}

/** A CFI step without its assertions: `4[chap01ref;b=1]` -> `4`. */
function cfiStep(step: string): string {
  const bracket = step.indexOf('[')
  return bracket === -1 ? step : step.slice(0, bracket)
}

/**
 * The spine index a CFI names, or `null` when the string is not one.
 *
 * A CFI opens at the package document and steps to the spine's own `itemref`
 * list — `/6/N`, the N-th itemref, which is `2 * (index + 1)` — and then
 * leaves the package for the resource at `!`. That single number is the
 * chapter both engines write into `section` (ADR-0066, ADR-0077), so a row
 * made by the other engine can name its chapter here without this reader
 * understanding anything else about the position (ADR-0083).
 */
export function cfiSpineIndex(cfi: string): number | null {
  if (!cfi.startsWith('epubcfi(') || !cfi.endsWith(')')) return null
  const body = cfi.slice('epubcfi('.length, -1)
  /* the package part, before the `!` that leaves it for the resource */
  const inPackage = body.split('!')[0] ?? ''
  const steps = inPackage.split('/').filter((step) => step.length > 0)
  if (steps.length < 2) return null
  if (cfiStep(steps[0] ?? '') !== '6') return null

  const ordinal = Number.parseInt(cfiStep(steps[1] ?? ''), 10)
  if (!Number.isSafeInteger(ordinal) || ordinal < 2 || ordinal % 2 !== 0) return null
  return ordinal / 2 - 1
}

/**
 * The locator a CFI names, as near as this engine can get: the chapter it sits
 * in, at that chapter's first position. The CFI's offsets describe another
 * engine's layout and mean nothing here; its excerpt does, and the reader
 * searches for that phrase on its way to the passage (`searchQueryForExcerpt`).
 */
export function locatorForCfi(
  cfi: string,
  positions: Locator[],
  format: BookFormat,
): Locator | null {
  const index = cfiSpineIndex(cfi)
  if (index === null) return null

  /* a PDF's positions are its pages, one per spine item, so the index is the
     page — the same thing `section` means in that format */
  if (format === 'pdf') return positions[index] ?? null

  const href = readingOrderForPositions(positions)[index]
  if (href === undefined) return null
  const first = positions.find(
    (position) => hrefWithoutFragment(position.href) === href,
  )
  return first ?? { href, type: fallbackLocatorType(format) }
}

/**
 * Where an annotation is, in this reader's vocabulary: its own locator when it
 * has one, else the chapter the other engine's CFI names, else `null` — a row
 * this copy of the book cannot place at all. There is no third case to
 * report: a card says where the note is, never which device made it
 * (ADR-0083).
 */
export function annotationLocator(
  annotation: ReaderAnnotation,
  positions: Locator[],
  format: BookFormat,
): Locator | null {
  return locatorForAnnotation(annotation) ?? locatorForCfi(annotation.cfi, positions, format)
}

/** A local path as a `file://` URL, which is what `ReadiumView` is handed. */
export function toFileUrl(uri: string): string {
  if (uri.startsWith('file://') || uri.startsWith('content://')) return uri
  return uri.startsWith('/') ? `file://${uri}` : uri
}

/** The href without its fragment: chapter identity, as positions carry it. */
export function hrefWithoutFragment(href: string): string {
  const at = href.indexOf('#')
  return at === -1 ? href : href.slice(0, at)
}

/**
 * A chapter resource in the one form two clients can compare: percent-decoded,
 * its query and fragment gone, and its leading `./` or `/` dropped. The string
 * itself does not cross — the web writes foliate's zip-root path and Readium an
 * absolute URL — so only the resource does (ADR-0087).
 */
function chapterResource(href: string): string {
  const clean = href.split('#')[0]?.split('?')[0] ?? ''
  try {
    return decodeURI(clean).replace(/^\.?\//, '')
  } catch {
    /* a stray `%` is not a reason to throw: the undecoded string still names
       its resource */
    return clean.replace(/^\.?\//, '')
  }
}

/**
 * Whether a position's resource is the chapter a saved href names. An exact
 * match of the normalised forms comes first; otherwise the shorter is looked
 * for at a path boundary of the longer, because one client writes the path
 * under the zip root and the other the path under the file it opened. A bare
 * `endsWith` would match `notchapter2.xhtml` for `chapter2.xhtml` and open the
 * neighbouring chapter (ADR-0087).
 */
function sameChapterResource(positionHref: string, savedHref: string): boolean {
  const position = chapterResource(positionHref)
  const saved = chapterResource(savedHref)
  if (position.length === 0 || saved.length === 0) return false
  if (position === saved) return true

  const [long, short] = position.length > saved.length ? [position, saved] : [saved, position]
  if (!long.endsWith(short)) return false
  return long.charAt(long.length - short.length - 1) === '/'
}

/**
 * The identity of a place inside a book, stable across the extra text Readium
 * puts on a locator it reports later (a title, a snippet, the exact fragment).
 * Two locators with the same key are the same position for progress and for a
 * bookmark; the raw JSON is not, because Readium refines it as the page settles.
 */
export function locatorKey(locator: Locator): string {
  const href = hrefWithoutFragment(locator.href)
  const position = locator.locations?.position
  if (typeof position === 'number' && Number.isFinite(position)) {
    return `${href}#p${position}`
  }
  const progression = locator.locations?.progression
  if (typeof progression === 'number' && Number.isFinite(progression)) {
    return `${href}#g${progression.toFixed(6)}`
  }
  const total = locator.locations?.totalProgression
  if (typeof total === 'number' && Number.isFinite(total)) {
    return `${href}#t${total.toFixed(6)}`
  }
  return `${href}#start`
}

/** True when two locators describe the same place in the same book. */
export function sameLocator(left: Locator, right: Locator): boolean {
  return locatorKey(left) === locatorKey(right)
}

/**
 * The publication's reading order as its positions report it: the distinct
 * resources, fragment aside, in the order they first appear. A position list
 * carries one entry per position, so a chapter repeats once per page; the
 * distinct hrefs in that order are the spine's own ordinals — Readium exposes
 * no separate spine list (ADR-0077).
 */
export function readingOrderForPositions(positions: Locator[]): string[] {
  const order: string[] = []
  const seen = new Set<string>()
  for (const position of positions) {
    const href = hrefWithoutFragment(position.href)
    if (seen.has(href)) continue
    seen.add(href)
    order.push(href)
  }
  return order
}

/**
 * The spine index a locator sits in: its resource's ordinal in the reading
 * order, and 0 for a resource the positions do not cover. This is the number
 * the web reader writes into `section` (foliate's spine index), so a row from
 * either engine names the same chapter (ADR-0066, ADR-0077).
 */
export function sectionIndexForLocator(positions: Locator[], locator: Locator): number {
  const index = readingOrderForPositions(positions).indexOf(
    hrefWithoutFragment(locator.href),
  )
  return index === -1 ? 0 : index
}

/**
 * The locator's ordinal among the publication's positions, matched by resource
 * and then by `locations.position`. For a PDF one position is one page, and a
 * page index is what `section` means there; an EPUB's positions are pages
 * inside chapters, so this number is no section and never goes on the wire.
 */
export function positionIndexForLocator(positions: Locator[], locator: Locator): number {
  const wanted = hrefWithoutFragment(locator.href)
  const page = locator.locations?.position
  const exact = positions.findIndex(
    (position) =>
      hrefWithoutFragment(position.href) === wanted &&
      position.locations?.position === page,
  )
  if (exact !== -1) return exact
  const sameResource = positions.findIndex(
    (position) => hrefWithoutFragment(position.href) === wanted,
  )
  return sameResource === -1 ? 0 : sameResource
}

/**
 * What `section` holds, which `shared/reader.ts` defines per format: the spine
 * index for an EPUB, the page index for a PDF. A PDF's positions all share its
 * one resource, so its spine index would be 0 on every page (ADR-0077).
 */
export function sectionForLocator(
  positions: Locator[],
  locator: Locator,
  format: BookFormat,
): number {
  return format === 'pdf'
    ? positionIndexForLocator(positions, locator)
    : sectionIndexForLocator(positions, locator)
}

/**
 * The position nearest a whole-book fraction, for reopening where a CFI
 * position left off: closest `totalProgression` when positions carry one,
 * else the proportional index. A scale where every entry carries the same
 * value (an all-zero list — `totalProgression` is `(position - 1) / total`)
 * says nothing about position, so it answers by index rather than pinning the
 * owner to its first entry (ADR-0084).
 */
export function nearestPositionToFraction(
  positions: Locator[],
  fraction: number,
): Locator | undefined {
  if (positions.length === 0) return undefined
  const clamped = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0

  let best: Locator | undefined
  let bestDistance = Number.POSITIVE_INFINITY
  let firstValue: number | undefined
  let flat = true
  for (const position of positions) {
    const progression = position.locations?.totalProgression
    if (typeof progression !== 'number' || !Number.isFinite(progression)) continue
    if (firstValue === undefined) firstValue = progression
    else if (progression !== firstValue) flat = false
    const distance = Math.abs(progression - clamped)
    if (distance < bestDistance) {
      best = position
      bestDistance = distance
    }
  }
  /* one usable value is no scale either: it cannot place anything but itself */
  if (best !== undefined && !flat) return best

  const index = Math.min(
    positions.length - 1,
    Math.max(0, Math.round(clamped * (positions.length - 1))),
  )
  return positions[index]
}

/** How far through the book a locator is, 0–1. */
export function fractionForLocator(locator: Locator, positionsLength: number): number {
  /* The publication's own whole-book scale first: this is the number
     `nearestPositionToFraction` consumes, so what this reader writes is what
     it can read back, whatever shape the chapters have. The resource-relative
     `progression` is not that scale, and blending it with the position index
     is what made the written fraction unrecoverable (ADR-0084). */
  const total = locator.locations?.totalProgression
  if (typeof total === 'number' && Number.isFinite(total)) {
    return Math.min(1, Math.max(0, total))
  }

  /* a selection locator carries a place and a progression inside its own
     resource, not the publication's scale: the position index is all there is */
  const position = locator.locations?.position
  if (typeof position === 'number' && position > 0 && positionsLength > 0) {
    const progression = locator.locations?.progression
    const within =
      typeof progression === 'number' && Number.isFinite(progression)
        ? Math.min(1, Math.max(0, progression))
        : 0
    return Math.min(1, Math.max(0, (position - 1 + within) / positionsLength))
  }
  return 0
}

/**
 * Where inside its own chapter a locator sits, 0–1, or `undefined` when it
 * carries no fraction of the resource. Readium reports `locations.progression`
 * — the page's share of the resource's content — which is the one page scale
 * both engines measure the same way; `fraction` above is a whole-book measure
 * that has drifted by the time a chapter is reached (ADR-0084, ADR-0089).
 */
export function chapterFractionForLocator(locator: Locator): number | undefined {
  const progression = locator.locations?.progression
  if (typeof progression !== 'number' || !Number.isFinite(progression)) return undefined
  return Math.min(1, Math.max(0, progression))
}

/**
 * The position a chapter's own fraction names, by the rule this engine lands
 * with. `EpubNavigatorFragment.notifyCurrentLocation` picks
 * `ceil(progression * (n - 1))` out of the resource's positions, so the place a
 * resume is sent to and the place the landing reports are the same position —
 * which is what lets an opening tell a landing from a move (ADR-0085).
 *
 * An empty chapter places nothing; a fraction outside 0–1 is clamped, because a
 * row is data from another device and must not be able to throw.
 */
export function positionAtChapterFraction(
  chapter: Locator[],
  fraction: number,
): Locator | undefined {
  if (chapter.length === 0) return undefined
  const clamped = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0))
  const index = Math.min(
    chapter.length - 1,
    Math.max(0, Math.ceil(clamped * (chapter.length - 1))),
  )
  return chapter[index]
}

/**
 * Where a saved position reopens: the chapter its href or `section` names, then
 * the place inside that chapter.
 *
 * The href is the chapter proper: it names a resource, and it survives a
 * positions list that does not report every spine item — the case where the
 * derived ordinal is confidently one chapter ahead (ADR-0084, ADR-0077). A row
 * with no href falls back to `section`, the spine ordinal both engines write;
 * a PDF keeps that ordinal either way, because its `section` is the page index
 * and its every page is the one resource.
 *
 * The place inside the chapter is `chapterFraction`, measured on the chapter's
 * own markup — the only scale the two engines share. The whole-book `fraction`
 * cannot answer here: foliate weighs a section by its uncompressed bytes and
 * Readium by its stored bytes, so by chapter 19 of a real book the drift is
 * wider than the chapter and every place in it lands on its first page
 * (ADR-0084, ADR-0089). A row written before the field existed still falls back
 * to it — the chapter's edge is a better answer than another chapter.
 *
 * No positions is no target, and a chapter the publication cannot place falls
 * back to the fraction rather than throwing (ADR-0084, ADR-0087).
 */
export function resumeTargetFor(
  positions: Locator[],
  saved: { section: number; fraction: number; href?: string; chapterFraction?: number },
  format: BookFormat,
): Locator | undefined {
  if (positions.length === 0) return undefined
  const index = saved.section

  if (format === 'pdf') {
    if (Number.isInteger(index) && index >= 0) {
      /* one resource, one position per page: the section is the page, and a
         href names that one resource on every page, so it places nothing. A
         PDF has no fraction of a chapter either — a page is a page */
      const page = positions[index]
      if (page !== undefined) return page
    }
    return nearestPositionToFraction(positions, saved.fraction)
  }

  const inside = saved.chapterFraction
  const hasInside = typeof inside === 'number' && Number.isFinite(inside)

  const wanted = saved.href
  if (wanted !== undefined && wanted.length > 0) {
    const chapter = positions.filter((position) => sameChapterResource(position.href, wanted))
    /* a resource this list does not report is not placeable by an ordinal: the
       number is the one the shift corrupts, so the fraction answers instead */
    if (chapter.length === 0) return nearestPositionToFraction(positions, saved.fraction)
    return placeInChapter(chapter, hasInside ? inside : undefined, saved.fraction)
  }

  if (Number.isInteger(index) && index >= 0) {
    const resource = readingOrderForPositions(positions)[index]
    if (resource !== undefined) {
      const chapter = positions.filter(
        (position) => hrefWithoutFragment(position.href) === resource,
      )
      const target = placeInChapter(chapter, hasInside ? inside : undefined, saved.fraction)
      if (target !== undefined) return target
    }
  }

  /* no placeable section: the fraction is all that is left */
  return nearestPositionToFraction(positions, saved.fraction)
}

/**
 * A place inside one chapter: the position the chapter's own fraction names,
 * carrying that fraction so the engine scrolls to the page rather than to the
 * position's grid step — Readium lands a locator on
 * `round(progression * pages)` (`R2EpubPageFragment.loadLocator`), and one of
 * its positions is worth more than a page in a long chapter. Without a fraction
 * the whole-book one, which names no page here, still picks the nearest edge
 * (ADR-0089).
 */
function placeInChapter(
  chapter: Locator[],
  chapterFraction: number | undefined,
  fraction: number,
): Locator | undefined {
  if (chapterFraction === undefined) return nearestPositionToFraction(chapter, fraction)
  const target = positionAtChapterFraction(chapter, chapterFraction)
  if (target === undefined) return undefined
  const clamped = Math.min(1, Math.max(0, chapterFraction))
  return {
    ...target,
    locations: { ...target.locations, progression: clamped },
  }
}

/* -------------------------------------------------------------- the open -- */

/**
 * The part of a reported locator the opening rules read. Readium refines the
 * locator as the page settles (a title, a snippet, the exact fragment), so the
 * whole object is not the identity of a place — these fields are.
 */
export type LocatorMark = {
  key: string
  href: string
  position?: number
  totalProgression?: number
}

/** The mark a reported locator carries, for `openingVerdict`. */
export function markForLocator(locator: Locator): LocatorMark {
  const mark: LocatorMark = { key: locatorKey(locator), href: locator.href }
  const position = locator.locations?.position
  if (typeof position === 'number' && Number.isFinite(position)) mark.position = position
  const total = locator.locations?.totalProgression
  if (typeof total === 'number' && Number.isFinite(total)) mark.totalProgression = total
  return mark
}

/**
 * Whether a reported selection means the owner is holding words right now.
 *
 * `onSelectionChange` reports the selection as it exists, and reports the clear
 * as an event that has neither a locator nor words, so this is the whole state
 * the capture rule needs (ADR-0091). The excerpt is read from `selectedText`
 * or from the locator's own highlight, because the two arrive together but
 * only one of them is guaranteed.
 */
export function selectionActive(event: SelectionEvent): boolean {
  const words = event.selectedText ?? event.locator?.text?.highlight ?? ''
  return words.trim().length > 0
}

/**
 * Where an open stands, as `ReaderScreen` holds it in its refs. An opening is
 * not a capture: the engine lays the book out, travels to a saved position,
 * and repaints a place it already reported, and none of that is a move the
 * owner made (ADR-0072, ADR-0085).
 */
export type OpeningState = {
  /** the publication reported ready */
  ready: boolean
  /** the open is over: a report can be the owner's capture from here on */
  armed: boolean
  /** the keys the engine emitted while opening, plus the publication's first */
  openingKeys: ReadonlySet<string>
  /** where the resume was sent, when there is one */
  resumeTarget: Locator | null
  /** how many positions the publication has: the landing tolerance */
  resumeOf: number
  /** the place last accounted for, written or not */
  lastWrittenKey: string | null
  /** the book's start: the publication's first position, or the first key */
  startKey: string | null
  /**
   * the owner has words selected right now (ADR-0091)
   *
   * Readium turns a page by scrolling the web view, and a paginated resource is
   * a strip of CSS columns, so a drag that shifts the viewport is reported as a
   * new locator — the same event a page turn produces. It is the selection's
   * event, not the reader's.
   */
  selecting: boolean
}

/** When an open stops waiting for the engine to land its resume. */
export type OpeningClock = {
  now: number
  deadline: number
}

/**
 * What one reported place answers. Only `write` is a capture: `arm` accepts
 * moves from here on, `remember` records the place as accounted for, so the
 * same report arriving again is a repaint rather than a move (ADR-0085), and
 * `follow` is whether the reader's own chrome may move to it at all (ADR-0091).
 */
export type OpeningVerdict = {
  readonly reason: 'opening' | 'resumed' | 'armed' | 'repeat' | 'capture' | 'selecting'
  readonly arm: boolean
  readonly remember: boolean
  readonly write: boolean
  readonly follow: boolean
}

const OPENING: OpeningVerdict = {
  reason: 'opening',
  arm: false,
  remember: false,
  write: false,
  follow: true,
}
const RESUMED: OpeningVerdict = {
  reason: 'resumed',
  arm: true,
  remember: true,
  write: false,
  follow: true,
}
const ARMED: OpeningVerdict = {
  reason: 'armed',
  arm: true,
  remember: true,
  write: false,
  follow: true,
}
const REPEAT: OpeningVerdict = {
  reason: 'repeat',
  arm: false,
  remember: false,
  write: false,
  follow: true,
}
const CAPTURE: OpeningVerdict = {
  reason: 'capture',
  arm: false,
  remember: true,
  write: true,
  follow: true,
}
/** The engine moving under a dragged handle: nothing moves, nothing is written. */
const SELECTING: OpeningVerdict = {
  reason: 'selecting',
  arm: false,
  remember: false,
  write: false,
  follow: false,
}

/**
 * Whether a reported place is where the resume was sent. This engine reports
 * its own locator for its landing and picks the position with
 * `ceil(progression * (n - 1))` (`EpubNavigatorFragment.notifyCurrentLocation`),
 * so the report can be the neighbouring position of the target: the landing is
 * a place, and a key is not a place (ADR-0085).
 */
function sameOpeningPlace(target: Locator, mark: LocatorMark, positions: number): boolean {
  const wanted = markForLocator(target)
  if (wanted.key === mark.key) return true

  if (hrefWithoutFragment(wanted.href) === hrefWithoutFragment(mark.href)) {
    const targetPosition = wanted.position
    const reported = mark.position
    if (targetPosition !== undefined && reported !== undefined) {
      if (Math.abs(targetPosition - reported) <= 1) return true
    }
  }

  /* the whole-book scale names no resource — one position's share is
     `1 / positions`, and a difference inside it is the same page */
  const targetTotal = wanted.totalProgression
  const reportedTotal = mark.totalProgression
  if (targetTotal !== undefined && reportedTotal !== undefined && positions > 1) {
    if (Math.abs(targetTotal - reportedTotal) <= 1 / positions + 1e-9) return true
  }

  return false
}

/**
 * Is a place the engine reported the owner's move? No capture is accepted
 * before the publication is ready, and a resume landing or the deadline that
 * gives up on it arms the open without writing anything (ADR-0085).
 */
export function openingVerdict(
  state: OpeningState,
  mark: LocatorMark,
  clock: OpeningClock,
): OpeningVerdict {
  /* a selection is not the reader: the engine reports the viewport shifting
     under a dragged handle, which is neither a move nor a page (ADR-0091) */
  if (state.selecting) return SELECTING

  /* before ready, every report is the engine laying the book out */
  if (!state.ready) return OPENING

  /* a key the opening emitted is the engine settling again, not a move */
  if (state.openingKeys.has(mark.key)) return OPENING

  /* the resume landing, by place: the report of it is the engine's own locator
     and can be one position away from the target (ADR-0085) */
  if (
    state.resumeTarget !== null &&
    sameOpeningPlace(state.resumeTarget, mark, state.resumeOf)
  ) {
    return RESUMED
  }

  /* until the open settles — its window passes, or the resume lands — nothing
     the engine reports is the owner's move */
  if (!state.armed && clock.now < clock.deadline) return OPENING

  /* the book's start is never a capture before the first write: with no
     positions the publication offers no start key, so the first key the engine
     reports stands in for it */
  if (state.lastWrittenKey === null && mark.key === state.startKey) return OPENING

  /* a reflow repaints the place already accounted for: it is not a capture,
     and sending it would bump the timestamp for nothing */
  if (mark.key === state.lastWrittenKey) return REPEAT

  /* the open is over. The report that ends it — nothing accounted for yet, so
     the deadline gave up on the resume — arms and writes nothing; the move
     after it is the owner's capture. */
  return state.lastWrittenKey === null ? ARMED : CAPTURE
}

/** `position/length` when the publication has positions, else the percent read. */
export function positionLabel(locator: Locator | null, positionsLength: number): string {
  const position = locator?.locations?.position
  if (positionsLength > 0 && typeof position === 'number' && position > 0) {
    return `${Math.round(position)} / ${positionsLength}`
  }
  if (locator === null) return formatPercent(0)
  return formatPercent(fractionForLocator(locator, positionsLength))
}

/**
 * Where an annotation sits, in the same words the web reader uses: a PDF gives
 * a page, an EPUB a chapter. A CFI row is placed by the chapter its spine item
 * names, so every card answers the same way whatever device wrote it
 * (ADR-0083); only a row this copy of the book cannot place says `—`.
 */
export function annotationPlaceLabel(
  annotation: ReaderAnnotation,
  positions: Locator[],
  format: BookFormat,
): string {
  const locator = annotationLocator(annotation, positions, format)
  if (locator === null) return '—'
  const section = sectionForLocator(positions, locator, format)
  return format === 'pdf' ? `p. ${section + 1}` : `Ch. ${section + 1}`
}

/** The bookmark on this exact place, if the owner already made one. */
export function bookmarkAtLocator(
  annotations: ReaderAnnotation[],
  locator: Locator,
): ReaderAnnotation | undefined {
  return annotations.find((annotation) => {
    if (annotation.kind !== 'bookmark') return false
    const saved = locatorForAnnotation(annotation)
    return saved !== null && sameLocator(saved, locator)
  })
}

/* ------------------------------------------------------------ decorations -- */

/**
 * The locator a row is painted at, or `null` when this copy cannot paint it.
 *
 * A locator row is its own place. A CFI row's offsets describe foliate's DOM
 * and are never read here (ADR-0066, ADR-0083), but a decoration does not need
 * them: Readium resolves a decoration's locator from its `text.highlight` with
 * a quote anchor inside the resource the `href` names, so the chapter the CFI's
 * spine item names and the excerpt are a complete anchor (ADR-0090). A PDF is
 * not a text surface on this platform, so a desktop PDF row has no quote to
 * anchor to and stays listed and unpainted (gap 5, gap 6).
 */
export function decorationLocatorFor(
  annotation: ReaderAnnotation,
  positions: Locator[],
  format: BookFormat,
): Locator | null {
  const own = locatorForAnnotation(annotation)
  if (own !== null) return own
  if (format === 'pdf') return null

  const excerpt = annotation.excerpt?.trim()
  if (excerpt === undefined || excerpt.length === 0) return null
  const chapter = locatorForCfi(annotation.cfi, positions, format)
  if (chapter === null) return null

  /* the engine matches a decoration's href against the served resource, so the
   * fragment is not part of the identity (positions carry it without one) */
  return {
    href: hrefWithoutFragment(chapter.href),
    type: chapter.type ?? fallbackLocatorType(format),
    text: { highlight: excerpt },
  }
}

/**
 * The decorations to paint: one `annotations` group holding every highlight and
 * note this copy can anchor — this dialect's own locators and the other
 * engine's CFIs by their chapter and excerpt (ADR-0090). Bookmarks are listed,
 * never painted, and a row with no excerpt or no chapter this book has is
 * skipped rather than painted at a guess.
 */
export function buildDecorations(
  annotations: ReaderAnnotation[],
  positions: Locator[],
  format: BookFormat,
): DecorationGroup[] {
  const decorations = annotations.flatMap((annotation) => {
    if (annotation.kind === 'bookmark') return []
    const locator = decorationLocatorFor(annotation, positions, format)
    if (locator === null) return []
    return [
      {
        id: annotation.id,
        locator,
        style: { type: 'highlight', tint: decorationTint(annotation.color) },
        extras: {
          ...(annotation.excerpt ? { excerpt: annotation.excerpt } : {}),
          ...(annotation.note ? { note: annotation.note } : {}),
        },
      },
    ]
  })

  return [{ name: 'annotations', decorations }]
}

/* ------------------------------------------------------------------- toc -- */

export type TocEntry = {
  key: string
  title: string
  depth: number
  locator: Locator
}

/**
 * The contents list, flattened from the nested public link tree. Each
 * entry goes to the first position sharing its href (fragment aside);
 * without one it still goes somewhere sensible, a locator built from the
 * link itself.
 */
export function flattenToc(
  links: Link[],
  positions: Locator[],
  fallbackType: string,
): TocEntry[] {
  const entries: TocEntry[] = []

  const walk = (items: Link[], depth: number): void => {
    for (const link of items) {
      const target = hrefWithoutFragment(link.href)
      const position =
        positions.find((candidate) => candidate.href === link.href) ??
        positions.find(
          (candidate) => hrefWithoutFragment(candidate.href) === target,
        )
      const locator: Locator = position ?? {
        href: link.href,
        type: link.type ?? fallbackType,
      }
      const title = link.title?.trim()
      entries.push({
        key: `${link.href}#${entries.length}`,
        title: title && title.length > 0 ? title : target,
        depth,
        locator,
      })
      if (link.children && link.children.length > 0) walk(link.children, depth + 1)
    }
  }

  walk(links, 0)
  return entries
}

/** The media type a fallback TOC locator carries, by the book's format. */
export function fallbackLocatorType(format: BookFormat): string {
  return format === 'pdf' ? 'application/pdf' : 'application/xhtml+xml'
}

/* --------------------------------------------------------------- settings -- */

/** The reader's own themes; `sepia` exists only here, never as an app mode. */
export type ReadingTheme = 'light' | 'sepia' | 'dark'

export type ReaderSettings = {
  /** The size the owner picked, 16–28; mapped to a multiplier for Readium. */
  fontSize: number
  /** 1.2–1.8. */
  lineHeight: number
  theme: ReadingTheme
  /** How a PDF page is sized to the view. */
  pdfFit: 'contain' | 'width'
}

export const FONT_SIZE_DEFAULT = 18
export const LINE_HEIGHT_DEFAULT = 1.5
export const FONT_SIZE_MIN = 16
export const FONT_SIZE_MAX = 28
export const LINE_HEIGHT_MIN = 1.2
export const LINE_HEIGHT_MAX = 1.8

/** The defaults before storage answers: the system scheme picks the theme. */
export function defaultReaderSettings(systemTheme: ReadingTheme): ReaderSettings {
  return {
    fontSize: FONT_SIZE_DEFAULT,
    lineHeight: LINE_HEIGHT_DEFAULT,
    theme: systemTheme,
    pdfFit: 'contain',
  }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

/** Every persisted value back inside its range, whatever storage held. */
export function clampReaderSettings(settings: ReaderSettings): ReaderSettings {
  return {
    fontSize: Math.round(clamp(settings.fontSize, FONT_SIZE_MIN, FONT_SIZE_MAX)),
    lineHeight:
      Math.round(clamp(settings.lineHeight, LINE_HEIGHT_MIN, LINE_HEIGHT_MAX) * 10) / 10,
    theme: settings.theme,
    pdfFit: settings.pdfFit,
  }
}

/** Stored settings read back, or the defaults for the system scheme. */
export function parseReaderSettings(
  raw: string | null,
  systemTheme: ReadingTheme,
): ReaderSettings {
  const fallback = defaultReaderSettings(systemTheme)
  if (raw === null) return fallback

  try {
    const parsed = JSON.parse(raw) as Partial<ReaderSettings>
    return clampReaderSettings({
      fontSize:
        typeof parsed.fontSize === 'number' && Number.isFinite(parsed.fontSize)
          ? parsed.fontSize
          : fallback.fontSize,
      lineHeight:
        typeof parsed.lineHeight === 'number' && Number.isFinite(parsed.lineHeight)
          ? parsed.lineHeight
          : fallback.lineHeight,
      theme:
        parsed.theme === 'light' || parsed.theme === 'sepia' || parsed.theme === 'dark'
          ? parsed.theme
          : fallback.theme,
      pdfFit:
        parsed.pdfFit === 'width' || parsed.pdfFit === 'contain'
          ? parsed.pdfFit
          : fallback.pdfFit,
    })
  } catch {
    return fallback
  }
}

/** Reader theme -> the generated paper colours it is painted with. */
const READER_THEME_TOKENS: Record<
  ReadingTheme,
  (typeof objects.reader)[keyof typeof objects.reader]
> = {
  light: objects.reader.paper,
  sepia: objects.reader.sepia,
  dark: objects.reader.night,
}

/**
 * Settings as Readium preferences. Typography applies to EPUB only; a PDF
 * gets its fit and the theme's paper colour, and the rest is left unset
 * rather than sent to a navigator that would ignore it.
 */
export function readerPreferences(
  settings: ReaderSettings,
  format: BookFormat,
): Preferences {
  const paper = READER_THEME_TOKENS[settings.theme]
  if (format === 'pdf') {
    return { backgroundColor: paper.bg, fit: settings.pdfFit }
  }
  return {
    // The stored 16–28 scale as Readium's multiplier: 16 -> 1.0, 28 -> 1.75.
    fontSize: settings.fontSize / FONT_SIZE_MIN,
    lineHeight: settings.lineHeight,
    theme: settings.theme,
    backgroundColor: paper.bg,
    textColor: paper.ink,
    /* Paginated, like the desktop reader. Left unset, the Android navigator
       opens a reflowable book as one long scroll, and a tap slides the text
       instead of turning the page. */
    scroll: false,
  }
}

/* ------------------------------------------------------------ capabilities -- */

/**
 * Whether the selection menu may be offered: for a PDF, never (Android's
 * PDF navigator is not selectable — see the file header's measured facts,
 * and `capabilities.selection` once the publication reports it); for an
 * EPUB, until its capabilities say otherwise.
 */
export function selectionSupported(
  format: BookFormat,
  capabilities: Capabilities | null,
): boolean {
  if (format === 'pdf') return false
  if (capabilities !== null) return capabilities.selection
  return true
}

/** The persistent, discreet PDF sentence; shown by the reader screen. */
export const PDF_READ_ONLY_NOTICE =
  'PDFs are read-only on Android. Highlights and notes live in the desktop app.'
