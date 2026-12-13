/// <reference types="node" />
/*
 * The page a resume lands on, across the two engines.
 *
 * The owner's report, step by step: reading `El diario de un hombre
 * decepcionado` on the desktop, leaving it on a page of chapter «1912»
 * (`Chapter 19` in the reader's chrome), opening the same book on the phone —
 * which lands at the *top of the chapter* instead of that page — turning one
 * page there and coming back to the desktop, which now reopens at the chapter's
 * start. Two devices, one chapter, and the place inside it is lost in both
 * directions.
 *
 * The measurements below are that book's, taken from its `content.opf` spine
 * and its ZIP directory: per resource, the uncompressed size (what foliate
 * weighs a section by — `view.js` reads the entry's `uncompressedSize`) and the
 * stored (deflated) size (what Readium splits into `ceil(stored / 1024)`
 * positions, `EpubPositionsService.ReflowableStrategy.ArchiveEntryLength`). The
 * book itself is not in the repository; its numbers are what makes the two
 * scales drift apart far enough for the bug to be reproducible, and they are
 * what these tests replay.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import type { Locator } from 'react-native-readium'
import { hrefWithoutFragment, resumeTargetFor } from '../reader/readerLogic.ts'

/** `[href, uncompressed bytes, stored bytes]`, in reading order. */
const DIARY_SPINE: ReadonlyArray<readonly [string, number, number]> = [
  ['Text/cubierta.xhtml', 446, 299],
  ['Text/sinopsis.xhtml', 1822, 1073],
  ['Text/titulo.xhtml', 663, 409],
  ['Text/info.xhtml', 705, 455],
  ['Text/nota.xhtml', 1953, 1147],
  ['Text/prologo.xhtml', 8166, 3906],
  ['Text/seleccion.xhtml', 509, 355],
  ['Text/primera.xhtml', 464, 311],
  ['Text/1903.xhtml', 7501, 3327],
  ['Text/1904.xhtml', 4750, 2113],
  ['Text/1905.xhtml', 4211, 1904],
  ['Text/1906.xhtml', 5853, 2735],
  ['Text/1907.xhtml', 6793, 3073],
  ['Text/1908.xhtml', 16343, 6819],
  ['Text/1909.xhtml', 8938, 4073],
  ['Text/1910.xhtml', 23626, 9650],
  ['Text/1911.xhtml', 51138, 19742],
  ['Text/segunda.xhtml', 485, 319],
  ['Text/1912.xhtml', 31266, 12522],
  ['Text/1913.xhtml', 74802, 28352],
  ['Text/1914.xhtml', 133413, 50981],
  ['Text/1915a.xhtml', 114047, 44006],
  ['Text/tercera.xhtml', 470, 316],
  ['Text/1915b.xhtml', 17222, 7102],
  ['Text/1916.xhtml', 104150, 39778],
  ['Text/1917.xhtml', 69167, 26566],
  ['Text/autor.xhtml', 2159, 1278],
  ['Text/notas.xhtml', 54323, 15707],
]

/** `x1912.xhtml` — the spine item the desktop named, and read, as `Chapter 19`. */
const CHAPTER = 18

/** How the phone names a resource: an absolute URL under the file it opened. */
const PHONE_ROOT = 'file:///data/user/0/dev.library.files/library/books/7/'

/** The chapter as the phone names it, and as the desktop names it. */
const PHONE_CHAPTER = `${PHONE_ROOT}OEBPS/Text/1912.xhtml`
const WEB_CHAPTER = 'OEBPS/Text/1912.xhtml'

/** The place the desktop left: the page that opens on «—A ti te disgusta el
 * estilo asilvestrado, pero yo lo prefiero…», 3412 characters into a chapter of
 * 30169. Read as the fraction of the chapter's own text, which is the scale
 * both engines can measure (ADR-0089). */
const LEFT_AT = 3412 / 30169

/**
 * The positions Readium reports, by its own rule: `ceil(stored / 1024)` per
 * resource, numbered from one across the whole publication, `progression` an
 * ordinal inside the resource and `totalProgression` the position over the
 * total (`EpubPositionsService`).
 */
function readiumPositions(
  spine: ReadonlyArray<readonly [string, number, number]>,
  root = '',
): Locator[] {
  const counts = spine.map(([, , stored]) => Math.max(1, Math.ceil(stored / 1024)))
  const total = counts.reduce((sum, count) => sum + count, 0)
  const positions: Locator[] = []
  for (const [index, [href]] of spine.entries()) {
    const count = counts[index] ?? 1
    for (let position = 0; position < count; position += 1) {
      const ordinal = positions.length + 1
      positions.push({
        href: `${root}OEBPS/${href}`,
        type: 'application/xhtml+xml',
        locations: {
          position: ordinal,
          progression: position / count,
          totalProgression: (ordinal - 1) / total,
        },
      })
    }
  }
  return positions
}

/**
 * The whole-book fraction foliate reports at a place inside one section: the
 * uncompressed bytes before it over the book's total (`SectionProgress`).
 */
function foliateFraction(
  spine: ReadonlyArray<readonly [string, number, number]>,
  section: number,
  chapterFraction: number,
): number {
  const total = spine.reduce((sum, [, uncompressed]) => sum + uncompressed, 0)
  const before = spine
    .slice(0, section)
    .reduce((sum, [, uncompressed]) => sum + uncompressed, 0)
  const size = spine[section]?.[1] ?? 0
  return (before + chapterFraction * size) / total
}

/** The chapter's positions, in the order the engine reports them. */
function chapterPositions(positions: Locator[]): Locator[] {
  return positions.filter((position) => hrefWithoutFragment(position.href).endsWith('1912.xhtml'))
}

test('the two engines place one chapter in different halves of the book', () => {
  const positions = readiumPositions(DIARY_SPINE, PHONE_ROOT)
  const chapter = chapterPositions(positions)

  const readiumStart = chapter[0]?.locations?.totalProgression ?? 0
  const foliateStart = foliateFraction(DIARY_SPINE, CHAPTER, 0)
  const foliateEnd = foliateFraction(DIARY_SPINE, CHAPTER, 1)

  /* Readium weighs a 31 KB chapter by its 12 KB of stored bytes; foliate weighs
     it by all 31 KB, and the other twenty-seven resources of this book do not
     compress at the same rate. By chapter 19 the two scales have drifted a
     whole chapter apart: every fraction foliate can report from inside «1912»
     is below the first position Readium gives it, so the fraction can never
     choose a page here — only the chapter (ADR-0084, ADR-0089). */
  assert.ok(
    foliateEnd < readiumStart,
    `foliate ends «1912» at ${foliateEnd.toFixed(4)}, Readium starts it at ${readiumStart.toFixed(4)}`,
  )
  /* and the drift is wider than the chapter itself: no place inside «1912»,
     however deep, is above Readium's start for it — not a rounding error, a
     scale that has run ahead of the chapter */
  assert.ok(
    readiumStart - foliateStart > foliateEnd - foliateStart,
    `drift ${(readiumStart - foliateStart).toFixed(4)} over a chapter of ${(foliateEnd - foliateStart).toFixed(4)}`,
  )
})

test('a page left on the desktop reopens the phone on that page, never at the chapter start', () => {
  const positions = readiumPositions(DIARY_SPINE, PHONE_ROOT)
  const chapter = chapterPositions(positions)
  assert.equal(chapter.length, 13)

  /* the row the desktop wrote: its own CFI dialect, the whole-book fraction on
     foliate's scale, the chapter's resource, and the chapter's own fraction.
     `section` and `href` are how the ordinal and the resource travel (ADR-0087) */
  const saved = {
    section: CHAPTER,
    fraction: foliateFraction(DIARY_SPINE, CHAPTER, LEFT_AT),
    href: WEB_CHAPTER,
    chapterFraction: LEFT_AT,
  }

  const target = resumeTargetFor(positions, saved, 'epub')
  const wanted = chapter[Math.ceil(LEFT_AT * (chapter.length - 1))]

  /* the page, not the chapter: the position the engine itself names for that
     progression (`ceil(progression * (n - 1))`, ADR-0085)… */
  assert.equal(target?.locations?.position, wanted?.locations?.position)
  /* …carrying the fraction to scroll to, so the landing is the page and not
     the position's own grid step (ADR-0089) */
  assert.equal(target?.locations?.progression, LEFT_AT)

  /* and never the first position of the chapter, which is what the owner saw:
     «1912» opening on «Por fin empiezo a reconciliarme con el trabajo…» */
  assert.notEqual(target?.locations?.position, chapter[0]?.locations?.position)
})

test('without the chapter fraction, the chapter is still the answer', () => {
  const positions = readiumPositions(DIARY_SPINE, PHONE_ROOT)
  const chapter = chapterPositions(positions)

  /* a row written before the field existed names its chapter and no page: the
     whole-book fraction is another engine's measurement, so the chapter's edge
     is the only honest landing left (ADR-0084) */
  const target = resumeTargetFor(
    positions,
    {
      section: CHAPTER,
      fraction: foliateFraction(DIARY_SPINE, CHAPTER, LEFT_AT),
      href: WEB_CHAPTER,
    },
    'epub',
  )

  assert.equal(hrefWithoutFragment(target?.href ?? ''), PHONE_CHAPTER)
  assert.equal(target?.locations?.position, chapter[0]?.locations?.position)
})
