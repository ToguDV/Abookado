/// <reference types="node" />
import assert from 'node:assert/strict'
import test from 'node:test'
import type { Locator } from 'react-native-readium'
import type { ReaderAnnotation } from '../../shared/reader.ts'
import {
  annotationLocator,
  annotationPlaceLabel,
  bookmarkAtLocator,
  buildDecorations,
  cfiSpineIndex,
  chapterFractionForLocator,
  decorationTint,
  fractionForLocator,
  hrefWithoutFragment,
  locatorForCfi,
  locatorKey,
  markForLocator,
  nearestPositionToFraction,
  openingVerdict,
  parseLocator,
  positionIndexForLocator,
  positionLabel,
  resumeTargetFor,
  sameLocator,
  searchQueryForExcerpt,
  sectionForLocator,
  sectionIndexForLocator,
  serializeLocator,
  selectionActive,
  selectionDraftForAction,
  type OpeningClock,
  type OpeningState,
} from '../reader/readerLogic.ts'

function locator(
  href: string,
  position: number,
  extras: Partial<Locator> = {},
): Locator {
  return {
    href,
    type: 'application/xhtml+xml',
    locations: { position, progression: position / 10, totalProgression: position / 100 },
    ...extras,
  }
}

function annotation(
  id: string,
  overrides: Partial<ReaderAnnotation> = {},
): ReaderAnnotation {
  return {
    id,
    bookId: 1,
    kind: 'highlight',
    cfi: JSON.stringify(locator('ch1.xhtml', 3)),
    dialect: 'locator',
    excerpt: 'passage',
    note: null,
    color: 'moss',
    createdAt: 100,
    updatedAt: 100,
    ...overrides,
  }
}

test('a locator key is the place, not the extra text Readium puts on it', () => {
  const first = locator('ch1.xhtml', 3, { title: 'Chapter one' })
  const second = locator('ch1.xhtml#frag', 3, {
    title: 'One',
    text: { before: 'a', highlight: 'b', after: 'c' },
  })
  const elsewhere = locator('ch2.xhtml', 4)

  assert.equal(locatorKey(first), locatorKey(second))
  assert.equal(sameLocator(first, second), true)
  assert.equal(sameLocator(first, elsewhere), false)
})

test('a bookmark is found by place, never by the raw locator JSON', () => {
  const rows = [
    annotation('bookmark', {
      kind: 'bookmark',
      color: 'opal',
      cfi: JSON.stringify(locator('ch1.xhtml', 3, { title: 'Saved' })),
    }),
    annotation('desktop', {
      kind: 'bookmark',
      dialect: 'cfi',
      cfi: 'epubcfi(/6/4!/4/2)',
    }),
  ]

  assert.equal(bookmarkAtLocator(rows, locator('ch1.xhtml', 3))?.id, 'bookmark')
  assert.equal(bookmarkAtLocator(rows, locator('ch1.xhtml', 4)), undefined)
})

test('a section is the spine index, not the locator index in the positions list', () => {
  /* one entry per position: a chapter repeats once per page */
  const positions = [
    locator('ch1.xhtml', 1),
    locator('ch1.xhtml', 2),
    locator('ch2.xhtml', 3),
    locator('ch2.xhtml', 4),
    locator('ch3.xhtml', 5),
  ]

  assert.equal(sectionIndexForLocator(positions, locator('ch2.xhtml', 4)), 1)
  /* the fragment is part of the resource, not a section of its own */
  assert.equal(sectionIndexForLocator(positions, locator('ch2.xhtml#note', 4)), 1)
  assert.equal(sectionIndexForLocator(positions, locator('ch1.xhtml#top', 1)), 0)
  /* a resource the positions never covered is the start, never a throw */
  assert.equal(sectionIndexForLocator(positions, locator('missing.xhtml', 9)), 0)
  assert.equal(sectionIndexForLocator([], locator('ch1.xhtml', 1)), 0)
})

test('an annotation place names a chapter for an EPUB and a page for a PDF', () => {
  const positions = [
    locator('ch1.xhtml', 1),
    locator('ch1.xhtml', 2),
    locator('ch2.xhtml', 3),
  ]
  const row = annotation('row', { cfi: JSON.stringify(locator('ch2.xhtml', 3)) })

  assert.equal(annotationPlaceLabel(row, positions, 'epub'), 'Ch. 2')

  /* a PDF has one resource and one position per page: the page is the index
     in the positions list, which the spine index could never be */
  const pages = [
    locator('book.pdf', 1),
    locator('book.pdf', 2),
    locator('book.pdf', 3),
  ]
  const page = annotation('page', { cfi: JSON.stringify(locator('book.pdf', 3)) })

  assert.equal(positionIndexForLocator(pages, locator('book.pdf', 3)), 2)
  assert.equal(sectionForLocator(pages, locator('book.pdf', 3), 'pdf'), 2)
  assert.equal(annotationPlaceLabel(page, pages, 'pdf'), 'p. 3')

  const desktop = annotation('desktop', { dialect: 'cfi', cfi: 'epubcfi(/6/4!/4/2)' })
  assert.equal(annotationPlaceLabel(desktop, positions, 'epub'), 'Ch. 2')
})

test('a CFI names its chapter by the spine item it steps to', () => {
  assert.equal(cfiSpineIndex('epubcfi(/6/4!/4/2,/1:0,/1:24)'), 1)
  assert.equal(cfiSpineIndex('epubcfi(/6/2[chap01ref]!/4/2/2)'), 0)
  /* the assertions are ids and parameters, never the ordinal */
  assert.equal(cfiSpineIndex('epubcfi(/6/8[chap04;b=2]!/4)'), 3)
  /* a fixed-layout page is the base CFI: the spine item alone */
  assert.equal(cfiSpineIndex('epubcfi(/6/14)'), 6)

  /* everything below is a position this reader cannot place: an offset inside
     a document, an itemref ordinal that is not one (`/6/N` is even), a step
     that is not the spine's list, another dialect entirely */
  assert.equal(cfiSpineIndex('epubcfi(/4/2/2:0)'), null)
  assert.equal(cfiSpineIndex('epubcfi(/6/3!/4)'), null)
  assert.equal(cfiSpineIndex('epubcfi(/6/0!/4)'), null)
  assert.equal(cfiSpineIndex('{"href":"ch1.xhtml"}'), null)
  assert.equal(cfiSpineIndex('epubcfi(/6/4!/4'), null)
  assert.equal(cfiSpineIndex(''), null)
})

test('a desktop CFI is placed at its chapter, in either format', () => {
  const positions = [
    locator('ch1.xhtml', 1),
    locator('ch1.xhtml', 2),
    locator('ch2.xhtml', 3),
  ]
  const desktop = annotation('desktop', {
    dialect: 'cfi',
    cfi: 'epubcfi(/6/4!/4/2/2,/1:0,/1:24)',
  })

  const chapter = annotationLocator(desktop, positions, 'epub')
  assert.equal(chapter?.href, 'ch2.xhtml')
  assert.equal(sectionForLocator(positions, chapter!, 'epub'), 1)
  /* a row this book cannot place says so, rather than being chapter one */
  assert.equal(locatorForCfi('epubcfi(/6/40!/4)', positions, 'epub'), null)
  assert.equal(locatorForCfi('not a cfi', positions, 'epub'), null)
  assert.equal(annotationLocator(desktop, [], 'epub'), null)
  assert.equal(
    annotationPlaceLabel(annotation('far', { dialect: 'cfi', cfi: 'epubcfi(/6/40!/4)' }), positions, 'epub'),
    '—',
  )

  /* a PDF's positions are its pages, one per spine item: the index is the page */
  const pages = [locator('book.pdf', 1), locator('book.pdf', 2), locator('book.pdf', 3)]
  const page = annotation('page', { dialect: 'cfi', cfi: 'epubcfi(/6/6)' })
  assert.equal(locatorForCfi(page.cfi, pages, 'pdf')?.locations?.position, 3)
  assert.equal(annotationPlaceLabel(page, pages, 'pdf'), 'p. 3')
})

test('the phrase to search for is the opening of the excerpt, never one word', () => {
  assert.equal(searchQueryForExcerpt(null), null)
  assert.equal(searchQueryForExcerpt('   '), null)
  /* one word matches every page it appears on: the chapter is the better answer */
  assert.equal(searchQueryForExcerpt('passage'), null)
  assert.equal(searchQueryForExcerpt('a b'), null)

  assert.equal(searchQueryForExcerpt('slow machine'), 'slow machine')
  assert.equal(
    searchQueryForExcerpt(
      'A library is a slow machine: it remembers where you stopped and waits there, patiently.',
    ),
    'A library is a slow machine: it remembers where you stopped and waits there,',
  )
})

test('decorations paint a row this copy can anchor: no bookmarks, no unplaceable CFI', () => {
  const positions = [locator('ch1.xhtml', 1), locator('ch2.xhtml', 2)]
  const groups = buildDecorations(
    [
      annotation('highlight'),
      annotation('note', { kind: 'note', color: 'sand', note: 'a note' }),
      annotation('bookmark', { kind: 'bookmark' }),
      annotation('desktop', {
        dialect: 'cfi',
        cfi: 'epubcfi(/6/4!/4/2)',
        excerpt: 'a passage the desktop marked',
      }),
      /* a chapter this copy of the book does not have */
      annotation('far', { dialect: 'cfi', cfi: 'epubcfi(/6/40!/4)' }),
      /* a CFI with nothing to anchor it to */
      annotation('wordless', { dialect: 'cfi', cfi: 'epubcfi(/6/4!/4/2)', excerpt: null }),
    ],
    positions,
    'epub',
  )

  assert.equal(groups.length, 1)
  assert.deepEqual(
    groups[0]?.decorations.map((decoration) => decoration.id),
    ['highlight', 'note', 'desktop'],
  )
  assert.equal(groups[0]?.decorations[1]?.extras?.note, 'a note')
})

test('a desktop CFI is painted by its excerpt, anchored to the chapter it names', () => {
  const positions = [
    locator('OEBPS/text/ch1.xhtml', 1),
    locator('OEBPS/text/ch2.xhtml', 2),
  ]
  const desktop = annotation('desktop', {
    kind: 'highlight',
    dialect: 'cfi',
    /* foliate's offsets after `!` are another layout's; the `/6/4` step is the
       chapter both engines call `section` (ADR-0083, ADR-0090) */
    cfi: 'epubcfi(/6/4!/4/2,/1:0,/1:24)',
    excerpt: '  the passage the desktop marked  ',
    color: 'opal',
  })

  const [group] = buildDecorations([desktop], positions, 'epub')
  const painted = group?.decorations[0]

  assert.equal(painted?.id, 'desktop')
  assert.equal(painted?.locator.href, 'OEBPS/text/ch2.xhtml')
  assert.equal(painted?.locator.type, 'application/xhtml+xml')
  /* the one thing both engines agree on is the words: Readium paints a
     decoration by the locator's `text.highlight` in that chapter (ADR-0090) */
  assert.deepEqual(painted?.locator.text, {
    highlight: 'the passage the desktop marked',
  })
  assert.equal(painted?.style.tint, decorationTint('opal'))
  assert.equal(painted?.extras?.excerpt, '  the passage the desktop marked  ')
})

test('a desktop row is not painted where a quote cannot place it', () => {
  const pages = [locator('book.pdf', 1), locator('book.pdf', 2)]
  const desktopPdf = annotation('pdf', {
    dialect: 'cfi',
    cfi: 'epubcfi(/6/4)',
    excerpt: 'a passage on a page',
  })
  /* a PDF's positions are pages, and its navigator is no text surface to anchor
     a quote to: the row is listed, never painted (gap 5, gap 6) */
  assert.deepEqual(buildDecorations([desktopPdf], pages, 'pdf')[0]?.decorations, [])

  /* a bookmark marks a place, not a passage */
  const bookmark = annotation('bookmark', {
    kind: 'bookmark',
    dialect: 'cfi',
    cfi: 'epubcfi(/6/4!/4/2)',
    excerpt: 'a passage',
  })
  const positions = [locator('ch1.xhtml', 1), locator('ch2.xhtml', 2)]
  assert.deepEqual(buildDecorations([bookmark], positions, 'epub')[0]?.decorations, [])

  /* no positions, no chapter to anchor the excerpt to */
  const desktop = annotation('desktop', {
    dialect: 'cfi',
    cfi: 'epubcfi(/6/4!/4/2)',
    excerpt: 'a passage',
  })
  assert.deepEqual(buildDecorations([desktop], [], 'epub')[0]?.decorations, [])
})

test('a position label is the published position when there is one', () => {
  const positions = [locator('ch1.xhtml', 1), locator('ch1.xhtml', 2)]
  assert.equal(positionLabel(locator('ch1.xhtml', 2), positions.length), '2 / 2')
  assert.equal(positionLabel(null, positions.length), '0%')
})

test('selection actions map to a kind and colour, and an unknown id does nothing', () => {
  assert.deepEqual(selectionDraftForAction('moss'), { kind: 'highlight', color: 'moss' })
  assert.deepEqual(selectionDraftForAction('note'), { kind: 'note', color: 'sand' })
  assert.equal(selectionDraftForAction('unknown'), null)
})

test('a locator round-trips through the cfi column, and malformed JSON is not one', () => {
  const saved = locator('ch1.xhtml', 3, { text: { highlight: 'passage' } })
  assert.deepEqual(parseLocator(JSON.stringify(saved)), saved)
  assert.equal(parseLocator('epubcfi(/6/4!/4/2)'), null)
  assert.equal(parseLocator('{"href":""}'), null)
  assert.equal(parseLocator('{"href":"ch1.xhtml","locations":{"position":2}}')?.href, 'ch1.xhtml')
  assert.equal(sectionIndexForLocator([saved], saved), 0)
})

test('a selection locator is capped before it reaches the route, and keeps its place', () => {
  const huge = {
    ...locator('text/ch1.xhtml', 3),
    text: {
      before: 'b'.repeat(5_000),
      highlight: 'h'.repeat(5_000),
      after: 'a'.repeat(5_000),
    },
  }

  const serialized = serializeLocator(huge)
  assert.ok(serialized.length <= 4_096, `${serialized.length} characters`)
  const round = parseLocator(serialized)
  assert.equal(round?.href, 'text/ch1.xhtml')
  assert.deepEqual(round?.locations, huge.locations)
  assert.equal(round?.text?.before?.length, 200)
  assert.equal(round?.text?.after?.length, 200)
  assert.equal(round?.text?.highlight?.length, 3_000)
})

/* -------------------------------------------------------------- resuming -- */

/** The chapter a target opens: its resource, fragment aside, or `none`. */
function chapterOf(target: Locator | undefined): string {
  return target === undefined ? 'none' : hrefWithoutFragment(target.href)
}

/**
 * A publication as Readium weighs it: `ceil(storedBytes / 1024)` positions per
 * spine section, so `totalProgression = (position - 1) / total`. Foliate weighs
 * a section by its uncompressed bytes instead, and the comments beside each
 * test state those shares: the two scales disagree on purpose, because that
 * disagreement is the bug (ADR-0084).
 *
 * A section is named by its href, so a test can build the list Readium reports
 * for a spine that is not one entry to one — a section with no positions at all
 * is simply absent from the list (ADR-0077, ADR-0087).
 */
function sectionPositions(sections: Array<{ href: string; count: number }>): Locator[] {
  const total = sections.reduce((sum, section) => sum + section.count, 0)
  const positions: Locator[] = []
  for (const section of sections) {
    for (let index = 0; index < section.count; index += 1) {
      const position = positions.length + 1
      positions.push(
        locator(section.href, position, {
          locations: {
            position,
            progression: section.count === 1 ? 0 : index / (section.count - 1),
            totalProgression: (position - 1) / total,
          },
        }),
      )
    }
  }
  return positions
}

/** A spine named `ch1.xhtml` onwards, one entry per count. `root` is what the
 * device's engine puts in front of a resource: an absolute path under the file
 * it opened (ADR-0087). */
function spinePositions(counts: number[], root = ''): Locator[] {
  return sectionPositions(
    counts.map((count, index) => ({ href: `${root}ch${index + 1}.xhtml`, count })),
  )
}

/** A PDF: one resource, one position per page, numbered from one. */
function pdfPages(count: number): Locator[] {
  const pages: Locator[] = []
  for (let index = 0; index < count; index += 1) {
    pages.push(
      locator('book.pdf', index + 1, {
        locations: {
          position: index + 1,
          progression: count === 1 ? 0 : index / (count - 1),
          totalProgression: index / count,
        },
      }),
    )
  }
  return pages
}

test('a saved position reopens in the chapter its section names, not where the fraction lands', () => {
  /* four spine sections of 30, 10, 30 and 30 Readium positions — 30%, 10%, 30%
     and 30% of the book — against foliate's uncompressed shares of 10%, 45%,
     10% and 35% */
  const positions = spinePositions([30, 10, 30, 30])

  /* the desktop's 0.50 is inside section 1 on foliate's scale (10%–55%) and
     inside section 2 on Readium's (40%–70%), which is the owner's report: the
     fraction alone opens a chapter they were not reading */
  assert.equal(chapterOf(nearestPositionToFraction(positions, 0.5)), 'ch3.xhtml')
  assert.equal(
    chapterOf(resumeTargetFor(positions, { section: 1, fraction: 0.5 }, 'epub')),
    'ch2.xhtml',
  )

  /* and the other way round: 0.67 is section 3 on foliate's scale (65%–100%)
     and section 2 on Readium's */
  assert.equal(chapterOf(nearestPositionToFraction(positions, 0.67)), 'ch3.xhtml')
  assert.equal(
    chapterOf(resumeTargetFor(positions, { section: 3, fraction: 0.67 }, 'epub')),
    'ch4.xhtml',
  )
})

test("inside the chapter, a row without one falls back to its whole-book fraction", () => {
  const positions = spinePositions([30, 10, 30, 30])

  /* the legacy answer: a row written before the chapter's own fraction existed
     has only the other engine's whole-book measure, which names a page here
     only because these fixtures share a scale. Real books do not: by chapter 19
     the drift is wider than the chapter (`reader.cross-engine.test.ts`), which
     is what `chapterFraction` exists for (ADR-0089) */
  assert.equal(
    resumeTargetFor(positions, { section: 2, fraction: 0.5 }, 'epub')?.locations
      ?.position,
    51,
  )
  assert.equal(
    resumeTargetFor(positions, { section: 2, fraction: 0.45 }, 'epub')?.locations
      ?.position,
    46,
  )
})

test('the chapter\'s own fraction chooses the page, and the whole-book one does not interfere', () => {
  const positions = spinePositions([30, 10, 30, 30])
  const chapter = positions.slice(40, 70)

  /* the place the engine itself names for a progression: `ceil(p * (n - 1))`,
     the rule `notifyCurrentLocation` reports a landing with (ADR-0085) */
  for (const inside of [0, 0.1, 0.5, 0.83, 1]) {
    const target = resumeTargetFor(
      positions,
      /* the whole-book fraction points at the chapter's *first* page, which is
         what the phone used to land on */
      { section: 2, fraction: 0.4, href: 'ch3.xhtml', chapterFraction: inside },
      'epub',
    )
    assert.equal(
      target?.locations?.position,
      chapter[Math.ceil(inside * (chapter.length - 1))]?.locations?.position,
      `inside ${inside}`,
    )
    /* and the target carries the fraction itself, so the engine scrolls to the
       page rather than to the position's own grid step (ADR-0089) */
    assert.equal(target?.locations?.progression, inside)
  }
})

test('a fraction of the chapter outside 0–1 is clamped, never trusted', () => {
  const positions = spinePositions([30, 10, 30, 30])
  const chapter = positions.slice(40, 70)

  /* a row is another device's data: a broken one must not throw or place at
     either end beyond the chapter */
  for (const [inside, edge] of [
    [-2, 0],
    [4, 1],
  ] as const) {
    const target = resumeTargetFor(
      positions,
      { section: 2, fraction: 0.5, chapterFraction: inside },
      'epub',
    )
    assert.equal(
      target?.locations?.position,
      chapter[Math.ceil(edge * (chapter.length - 1))]?.locations?.position,
      `inside ${inside}`,
    )
  }

  /* a fraction that is not a number is no fraction: the row is placed as one
     written before the field, never at a page it did not name */
  assert.deepEqual(
    resumeTargetFor(positions, { section: 2, fraction: 0.45, chapterFraction: Number.NaN }, 'epub'),
    resumeTargetFor(positions, { section: 2, fraction: 0.45 }, 'epub'),
  )
})

test("the chapter fraction is what this reader writes: the locator's own progression, clamped", () => {
  const at = (locations: Record<string, number>): Locator => ({
    href: 'ch1.xhtml',
    type: 'application/xhtml+xml',
    locations,
  })

  assert.equal(chapterFractionForLocator(locator('ch1.xhtml', 3)), 0.3)
  assert.equal(chapterFractionForLocator(at({ position: 3, progression: 0.42 })), 0.42)

  /* past the ends, a broken report; none at all, nothing to write */
  assert.equal(chapterFractionForLocator(at({ progression: 1.7 })), 1)
  assert.equal(chapterFractionForLocator(at({ progression: -0.2 })), 0)
  assert.equal(chapterFractionForLocator(at({ progression: Number.NaN })), undefined)
  assert.equal(
    chapterFractionForLocator({ href: 'ch1.xhtml', type: 'application/xhtml+xml' }),
    undefined,
  )
})

test("a fraction past the chapter's own range lands on its edge, never in the next chapter", () => {
  const positions = spinePositions([30, 10, 30, 30])

  /* section 1 holds positions 31–40 and its own scale ends at 0.39: 0.95 is a
     fraction from the other engine's scale, pointing past the chapter — the
     chapter still wins, and the answer is its edge, not the next one */
  const target = resumeTargetFor(positions, { section: 1, fraction: 0.95 }, 'epub')

  assert.equal(chapterOf(target), 'ch2.xhtml')
  assert.equal(target?.locations?.position, 40)
  assert.notEqual(chapterOf(target), 'ch3.xhtml')
})

test('a PDF reopens on the page its section names, and on the fraction without one', () => {
  const pages = pdfPages(20)

  /* the desktop's 5% is page 2; the saved section says page 4 */
  assert.equal(
    resumeTargetFor(pages, { section: 3, fraction: 0.05 }, 'pdf')?.locations?.position,
    4,
  )
  assert.equal(nearestPositionToFraction(pages, 0.05)?.locations?.position, 2)

  /* a page is not a fraction of a chapter: a PDF row that somehow carries one
     is placed by its page all the same */
  assert.equal(
    resumeTargetFor(pages, { section: 3, fraction: 0.05, chapterFraction: 0.9 }, 'pdf')
      ?.locations?.position,
    4,
  )

  /* a page the document does not have, a negative one and one that is not an
     index at all: the fraction answers, and nothing throws */
  for (const section of [20, -1, 2.5, Number.NaN]) {
    assert.equal(
      resumeTargetFor(pages, { section, fraction: 0.5 }, 'pdf')?.locations?.position,
      11,
      `section ${section}`,
    )
  }
})

test('a section the reading order does not have falls back to the fraction', () => {
  const positions = spinePositions([30, 10, 30, 30])

  /* the fraction is all that is left once the chapter cannot be placed */
  for (const section of [4, -1, 1.5, Number.NaN]) {
    assert.equal(
      chapterOf(resumeTargetFor(positions, { section, fraction: 0.5 }, 'epub')),
      'ch3.xhtml',
      `section ${section}`,
    )
  }
})

test('no positions is no target, whatever the format', () => {
  assert.equal(resumeTargetFor([], { section: 0, fraction: 0.5 }, 'epub'), undefined)
  assert.equal(resumeTargetFor([], { section: 3, fraction: 0.5 }, 'pdf'), undefined)
})

test('a positions list with an all-zero whole-book scale answers by index, not page one', () => {
  /* Readium reports `(position - 1) / total`, and a hand-built or older list
     can carry 0 on every entry; a scale that says nothing must never pin the
     owner to page one */
  const flat = Array.from({ length: 11 }, (_, index) =>
    locator('book.pdf', index + 1, {
      locations: { position: index + 1, progression: 0, totalProgression: 0 },
    }),
  )

  assert.equal(nearestPositionToFraction(flat, 0)?.locations?.position, 1)
  assert.equal(nearestPositionToFraction(flat, 0.5)?.locations?.position, 6)
  assert.equal(nearestPositionToFraction(flat, 1)?.locations?.position, 11)
})

test('a locator that carries a whole-book progression reports that, not a mixed index', () => {
  const positions = spinePositions([4, 4, 4])
  const eighth = positions[7]

  assert.equal(eighth?.locations?.totalProgression, 7 / 12)
  /* the publication's own answer, not the position index blended with a
     progression that is relative to the resource */
  assert.equal(fractionForLocator(eighth, positions.length), 7 / 12)
})

test('a fraction taken from a locator brings back the same position', () => {
  /* a whole-book position reports `(position - 1) / total`; reading it back
     through the same scale has to land on the position it came from, whatever
     the shape of the chapters */
  const positions = spinePositions([7, 3, 9, 5])
  for (const position of positions) {
    const back = nearestPositionToFraction(
      positions,
      fractionForLocator(position, positions.length),
    )
    assert.equal(
      back?.locations?.position,
      position.locations?.position,
      `position ${position.locations?.position} came back at ${back?.locations?.position}`,
    )
  }
})

test('a selection locator without a whole-book progression still answers by position', () => {
  /* a highlight's locator carries its place and its progression inside that
     resource, not the publication's scale: the position index is all there is */
  const selected = locator('ch2.xhtml', 4, {
    locations: { position: 4, progression: 0.5 },
  })
  assert.equal(fractionForLocator(selected, 10), 0.35)
})

/** The device's own root: what the phone hands its engine to open, so every
 * position it reports carries this in front of the resource (ADR-0087). */
const DEVICE_ROOT = 'file:///data/user/0/dev.library/files/books/7/OEBPS/'

test('a saved href names its chapter as a resource, never as a string', () => {
  /* each client writes the chapter in the form it has: the web foliate's
     zip-root path (`OEBPS/ch3.xhtml`), the phone the absolute path under the
     file it opened. They are the same resource, and a reader that compares the
     strings sees two books (ADR-0087). */
  const positions = spinePositions([30, 10, 30, 30], DEVICE_ROOT)

  /* the section is wrong on purpose — a pre-ADR-0077 index, or an ordinal the
     derived order shifted: the href is the witness that survives it */
  assert.equal(
    chapterOf(
      resumeTargetFor(
        positions,
        { section: 0, fraction: 0.5, href: 'OEBPS/ch3.xhtml' },
        'epub',
      ),
    ),
    `${DEVICE_ROOT}ch3.xhtml`,
  )

  /* the same chapter with what a careless writer leaves on it: a fragment and
     a query, neither of which names a different resource */
  for (const href of ['OEBPS/ch3.xhtml#p42', 'OEBPS/ch3.xhtml?page=42', 'OEBPS/ch3.xhtml#p1?x']) {
    assert.equal(
      chapterOf(resumeTargetFor(positions, { section: 0, fraction: 0.5, href }, 'epub')),
      `${DEVICE_ROOT}ch3.xhtml`,
      href,
    )
  }

  /* and percent-decoded: the zip stores a space as `%20` and neither client
     spells the resource the same way */
  const spaces = sectionPositions([
    { href: `${DEVICE_ROOT}text/chapter%201.xhtml`, count: 4 },
    { href: `${DEVICE_ROOT}text/chapter%202.xhtml`, count: 4 },
  ])
  assert.equal(
    chapterOf(
      resumeTargetFor(
        spaces,
        { section: 0, fraction: 0.9, href: 'OEBPS/text/chapter 2.xhtml' },
        'epub',
      ),
    ),
    `${DEVICE_ROOT}text/chapter%202.xhtml`,
  )

  /* a path boundary, not a substring: `notchapter2.xhtml` also ends with
     `chapter2.xhtml`, and matching it would open the neighbouring chapter */
  const neighbours = sectionPositions([
    { href: `${DEVICE_ROOT}text/chapter2.xhtml`, count: 4 },
    { href: `${DEVICE_ROOT}text/notchapter2.xhtml`, count: 4 },
  ])
  assert.equal(
    chapterOf(
      resumeTargetFor(neighbours, { section: 1, fraction: 0.1, href: 'chapter2.xhtml' }, 'epub'),
    ),
    `${DEVICE_ROOT}text/chapter2.xhtml`,
  )
})

test('a chapter the positions list does not report is placed by the fraction, never by a shifted ordinal', () => {
  /* the spine is a, b, c, d, and c reports no positions: a stored length under
     a kilobyte yields none under `ceil(storedBytes / 1024)`, so the derived
     reading order (ADR-0077) lists a, b and d, and "the third chapter" is `d`
     to every ordinal there is. A saved section that lands on the shift is
     placeable, so nothing falls back — the hole ADR-0084 records. */
  const positions = sectionPositions([
    { href: 'a.xhtml', count: 30 },
    { href: 'b.xhtml', count: 10 },
    { href: 'd.xhtml', count: 30 },
  ])

  /* the row names its own chapter, which this list does not report: an ordinal
     answers something else (2 is `d`, confidently one chapter ahead), so only
     the fraction can place the position */
  const target = resumeTargetFor(
    positions,
    { section: 2, fraction: 0.02, href: 'c.xhtml' },
    'epub',
  )

  assert.equal(chapterOf(target), 'a.xhtml')
  /* the fraction chose the page, not the chapter's first entry */
  assert.equal(target?.locations?.position, 2)

  /* what the ordinal would have answered instead: d's first position, 41 */
  assert.equal(
    resumeTargetFor(positions, { section: 2, fraction: 0.02 }, 'epub')?.locations?.position,
    41,
  )
})

test('a row without an href keeps the ordinal, with the caveat ADR-0077 records', () => {
  /* a row written before the href was on the wire carries no chapter resource:
     the ordinal is all there is, and on a shifted list it is one chapter ahead
     — the cost the fallback keeps rather than invents a chapter from */
  const positions = sectionPositions([
    { href: 'a.xhtml', count: 30 },
    { href: 'b.xhtml', count: 10 },
    { href: 'd.xhtml', count: 30 },
  ])

  assert.equal(
    chapterOf(resumeTargetFor(positions, { section: 1, fraction: 0.02 }, 'epub')),
    'b.xhtml',
  )
  assert.equal(
    chapterOf(resumeTargetFor(positions, { section: 2, fraction: 0.02 }, 'epub')),
    'd.xhtml',
  )
})

test('a PDF keeps its page in section, href or not', () => {
  /* every page of a PDF is one resource, so its href names every position and
     places none of them: `section` is the page there, and stays the answer */
  const pages = pdfPages(20)

  assert.equal(
    resumeTargetFor(pages, { section: 3, fraction: 0.05, href: 'book.pdf' }, 'pdf')
      ?.locations?.position,
    4,
  )
  assert.equal(
    resumeTargetFor(pages, { section: 20, fraction: 0.5, href: 'book.pdf' }, 'pdf')
      ?.locations?.position,
    11,
  )
})

/* -------------------------------------------------------------- the open -- */

/**
 * Where an open stands, as `ReaderScreen` holds it in its refs. Nothing is
 * ready, armed or accounted for unless a test says so: a report of a place is
 * not a capture by default (ADR-0085).
 */
function openState(overrides: Partial<OpeningState> = {}): OpeningState {
  return {
    ready: true,
    armed: false,
    openingKeys: new Set<string>(),
    resumeTarget: null,
    resumeOf: 0,
    lastWrittenKey: null,
    startKey: null,
    ...overrides,
    /* no selection is being dragged unless a test says so (ADR-0091) */
    selecting: overrides.selecting ?? false,
  }
}

/** The clock of an open: one deadline, `1_200 ms` after it started. */
const OPENED_AT = 1_000
const OPEN_DEADLINE = OPENED_AT + 1_200

function at(now: number): OpeningClock {
  return { now, deadline: OPEN_DEADLINE }
}

test('a resume report one position away from its target arms without writing', () => {
  /* Readium reports its own locator for where it landed, and picks the number
     with `ceil(progression * (n - 1))`: the neighbour of the target is the same
     page. An equality of keys never recognises it, the deadline arms the open,
     and the landing is written as a fresh capture that outranks the other
     device's row (ADR-0085). */
  const positions = spinePositions([4, 4, 4])
  const target = positions[4]

  /* the same chapter, one position on: only the resource and the number say so */
  const neighbour = locator('ch2.xhtml', 6, { locations: { position: 6, progression: 0.2 } })
  const sameChapter = openingVerdict(
    openState({ resumeTarget: target, resumeOf: positions.length }),
    markForLocator(neighbour),
    at(OPENED_AT + 200),
  )
  assert.equal(sameChapter.reason, 'resumed')
  assert.equal(sameChapter.write, false)

  /* one position on across a chapter edge: the resources differ, and the
     whole-book scale is what still places it, one share away */
  const edge = openingVerdict(
    openState({ resumeTarget: positions[3], resumeOf: positions.length }),
    markForLocator(target),
    at(OPENED_AT + 200),
  )
  assert.equal(edge.reason, 'resumed')
  assert.equal(edge.write, false)
})

test('a resume report of the same place arms the open and writes nothing', () => {
  /* the exact landing is not a capture either: it arms the open and seeds the
     place, and the write comes from the move that follows */
  const positions = spinePositions([4, 4, 4])
  const target = positions[4]

  const verdict = openingVerdict(
    openState({ resumeTarget: target, resumeOf: positions.length }),
    markForLocator(target),
    at(OPENED_AT + 150),
  )

  assert.equal(verdict.reason, 'resumed')
  assert.equal(verdict.arm, true)
  assert.equal(verdict.remember, true)
  assert.equal(verdict.write, false)
})

test('when the deadline gives up on the resume, the report arms and writes nothing', () => {
  /* the timer used to arm the open and let the very next event fall through to
     the write path, so a settle after 1.2 s was stored as the owner's capture
     stamped now; arming is a decision about the open, never a capture
     (ADR-0085) */
  const positions = spinePositions([4, 4, 4])
  const pending = {
    resumeTarget: positions[4],
    resumeOf: positions.length,
    startKey: 'ch1.xhtml#p1',
  }
  const settle = markForLocator(locator('ch1.xhtml', 2))

  /* the deadline's timer has fired ... */
  const armed = openingVerdict(
    openState({ ...pending, armed: true }),
    settle,
    at(OPEN_DEADLINE + 1),
  )
  assert.equal(armed.reason, 'armed')
  assert.equal(armed.arm, true)
  assert.equal(armed.write, false)

  /* ... and the clock alone, with no timer left to fire */
  const expired = openingVerdict(
    openState(pending),
    settle,
    at(OPEN_DEADLINE + 1),
  )
  assert.equal(expired.reason, 'armed')
  assert.equal(expired.write, false)
})

test('after arming, a new place is a capture and the place accounted is not', () => {
  /* the settle seeds the key it settled on: the engine re-reporting it is a
     repaint, and the owner's next move is the only thing written */
  const state = openState({
    armed: true,
    lastWrittenKey: 'ch1.xhtml#p4',
    startKey: 'ch1.xhtml#p1',
  })

  const moved = openingVerdict(
    state,
    markForLocator(locator('ch1.xhtml', 5)),
    at(OPENED_AT + 9_000),
  )
  assert.equal(moved.reason, 'capture')
  assert.equal(moved.write, true)

  const repaint = openingVerdict(
    state,
    markForLocator(locator('ch1.xhtml', 4)),
    at(OPENED_AT + 9_000),
  )
  assert.equal(repaint.reason, 'repeat')
  assert.equal(repaint.write, false)
})

test("the book's start is never a capture before the first write", () => {
  /* a publication with no positions offers no start key, so the engine's own
     first key stands in; the second distinct key it reports is the book's start
     too, and writing it dates the start as the owner's newest position, which
     outranks the other device's row (ADR-0085) */
  const start = markForLocator(locator('ch1.xhtml', 1))
  const settled = markForLocator(locator('ch1.xhtml', 2))
  const state = openState({ startKey: start.key, openingKeys: new Set([start.key]) })

  const atStart = openingVerdict(state, start, at(OPENED_AT + 100))
  assert.equal(atStart.reason, 'opening')
  assert.equal(atStart.write, false)

  /* the second distinct key, while the open is still laying the book out */
  const shell = openingVerdict(state, settled, at(OPENED_AT + 300))
  assert.equal(shell.write, false)

  /* and the start again, long after the deadline, with nothing written yet */
  const late = openingVerdict(state, start, at(OPEN_DEADLINE + 5_000))
  assert.equal(late.write, false)
})

test('a drag is not a page turn: a report while a text selection is open moves nothing', () => {
  /* Readium paginates a resource as a strip of CSS columns and turns the page
     by scrolling the web view, so the viewport moving under a dragged selection
     handle is reported as a new locator. It is not a move the owner made: the
     reader keeps its place, writes nothing, and the drag cannot date a position
     as the newest one across devices (ADR-0091). */
  const state = openState({
    armed: true,
    lastWrittenKey: 'ch1.xhtml#p4',
    startKey: 'ch1.xhtml#p1',
    selecting: true,
  })

  const dragging = openingVerdict(
    state,
    markForLocator(locator('ch1.xhtml', 5)),
    at(OPENED_AT + 9_000),
  )
  assert.equal(dragging.reason, 'selecting')
  assert.equal(dragging.write, false)
  assert.equal(dragging.remember, false)
  /* and the screen does not repaint its position chrome either: following the
     report is what made the reader stutter under the drag */
  assert.equal(dragging.follow, false)

  /* the rule is the selection's, not the place's: once it is cleared the same
     report is the owner's next move again */
  const cleared = openingVerdict(
    { ...state, selecting: false },
    markForLocator(locator('ch1.xhtml', 5)),
    at(OPENED_AT + 9_000),
  )
  assert.equal(cleared.reason, 'capture')
  assert.equal(cleared.write, true)
  assert.equal(cleared.follow, true)
})

test('a selection is active only while it has words, and a cleared report ends it', () => {
  assert.equal(selectionActive({ selectedText: 'passage', locator: locator('ch1.xhtml', 3) }), true)
  /* the library reports the clear as an event whose locator and words are gone */
  assert.equal(selectionActive({}), false)
  assert.equal(selectionActive({ selectedText: '', locator: locator('ch1.xhtml', 3) }), false)
  /* a whitespace-only selection is a tap that found no words */
  assert.equal(selectionActive({ selectedText: '   ', locator: locator('ch1.xhtml', 3) }), false)
})

test('a selection-shaped mark carries no position and does not throw', () => {
  /* a highlight's locator names its place in the resource and a progression
     inside it, not the publication's scale: the rules read what is there and
     answer "not the landing" instead of comparing undefined (ADR-0085) */
  const positions = spinePositions([4, 4, 4])
  const selection = markForLocator(
    locator('ch2.xhtml', 4, { locations: { progression: 0.5 } }),
  )

  const verdict = openingVerdict(
    openState({ resumeTarget: positions[4], resumeOf: positions.length }),
    selection,
    at(OPENED_AT + 200),
  )
  assert.equal(verdict.reason, 'opening')
  assert.equal(verdict.write, false)

  /* no positions is no scale either: the share a tolerance divides by is not
     there, and nothing throws */
  assert.equal(
    openingVerdict(
      openState({ resumeTarget: positions[4], resumeOf: 0 }),
      selection,
      at(OPENED_AT + 200),
    ).write,
    false,
  )
})
