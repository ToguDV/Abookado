/*
 * The native reader's pure decisions: no React, no SQLite, no storage, so
 * every rule below can be exercised in plain Node.
 *
 * The dialect here is the locator, never the desktop CFI: a saved position
 * or annotation whose `dialect` is not `'locator'` belongs to the web
 * reader and is carried through only to be labelled, never interpreted.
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
    if (typeof parsed.type !== 'string') return null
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

/** True when the row was written by a locator reader (this one), not the desktop. */
export function isLocatorAnnotation(annotation: ReaderAnnotation): boolean {
  return locatorForAnnotation(annotation) !== null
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

/** The spine index a locator sits in: first position with its href, else 0. */
export function sectionIndexForLocator(positions: Locator[], locator: Locator): number {
  const wanted = hrefWithoutFragment(locator.href)
  const index = positions.findIndex(
    (position) => hrefWithoutFragment(position.href) === wanted,
  )
  return index === -1 ? 0 : index
}

/**
 * The position nearest a whole-book fraction, for reopening where a CFI
 * position left off: closest `totalProgression` when positions carry one,
 * else the proportional index.
 */
export function nearestPositionToFraction(
  positions: Locator[],
  fraction: number,
): Locator | undefined {
  if (positions.length === 0) return undefined
  const clamped = Number.isFinite(fraction) ? Math.min(1, Math.max(0, fraction)) : 0

  let best: Locator | undefined
  let bestDistance = Number.POSITIVE_INFINITY
  for (const position of positions) {
    const progression = position.locations?.totalProgression
    if (typeof progression !== 'number') continue
    const distance = Math.abs(progression - clamped)
    if (distance < bestDistance) {
      best = position
      bestDistance = distance
    }
  }
  if (best !== undefined) return best

  const index = Math.min(
    positions.length - 1,
    Math.max(0, Math.round(clamped * (positions.length - 1))),
  )
  return positions[index]
}

/** How far through the book a locator is, 0–1. */
export function fractionForLocator(locator: Locator, positionsLength: number): number {
  /* `totalProgression` is computed from the publication's positions, and on
     a short book every position can report 0 until the next chapter. The
     position plus its progression inside it is the finer measure: a turn
     inside chapter one moves the bar instead of leaving it at zero. */
  const position = locator.locations?.position
  if (typeof position === 'number' && position > 0 && positionsLength > 0) {
    const progression = locator.locations?.progression
    const within =
      typeof progression === 'number' && Number.isFinite(progression)
        ? Math.min(1, Math.max(0, progression))
        : 0
    return Math.min(1, Math.max(0, (position - 1 + within) / positionsLength))
  }

  const total = locator.locations?.totalProgression
  if (typeof total === 'number' && Number.isFinite(total)) {
    return Math.min(1, Math.max(0, total))
  }
  return 0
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

/* ------------------------------------------------------------ decorations -- */

/**
 * The decorations to paint: one `annotations` group holding this dialect's
 * highlights and notes. Bookmarks are listed, never painted, and desktop
 * (CFI) rows are skipped whatever their kind — Readium could not place
 * them and the reader must not pretend otherwise.
 */
export function buildDecorations(annotations: ReaderAnnotation[]): DecorationGroup[] {
  const decorations = annotations.flatMap((annotation) => {
    if (annotation.kind === 'bookmark') return []
    const locator = locatorForAnnotation(annotation)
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
