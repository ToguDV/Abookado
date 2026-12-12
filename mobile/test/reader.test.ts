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
  fractionForLocator,
  hrefWithoutFragment,
  locatorForCfi,
  locatorKey,
  nearestPositionToFraction,
  parseLocator,
  positionIndexForLocator,
  positionLabel,
  resumeTargetFor,
  sameLocator,
  searchQueryForExcerpt,
  sectionForLocator,
  sectionIndexForLocator,
  serializeLocator,
  selectionDraftForAction,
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

test('decorations paint this dialect only: no bookmarks, no desktop CFIs', () => {
  const groups = buildDecorations([
    annotation('highlight'),
    annotation('note', { kind: 'note', color: 'sand', note: 'a note' }),
    annotation('bookmark', { kind: 'bookmark' }),
    annotation('desktop', { dialect: 'cfi', cfi: 'epubcfi(/6/4!/4/2)' }),
  ])

  assert.equal(groups.length, 1)
  assert.deepEqual(
    groups[0]?.decorations.map((decoration) => decoration.id),
    ['highlight', 'note'],
  )
  assert.equal(groups[0]?.decorations[1]?.extras?.note, 'a note')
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
 */
function spinePositions(counts: number[]): Locator[] {
  const total = counts.reduce((sum, count) => sum + count, 0)
  const positions: Locator[] = []
  counts.forEach((count, section) => {
    for (let index = 0; index < count; index += 1) {
      const position = positions.length + 1
      positions.push(
        locator(`ch${section + 1}.xhtml`, position, {
          locations: {
            position,
            progression: count === 1 ? 0 : index / (count - 1),
            totalProgression: (position - 1) / total,
          },
        }),
      )
    }
  })
  return positions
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

test('inside the chapter it reopens, the fraction still chooses the page', () => {
  const positions = spinePositions([30, 10, 30, 30])

  /* section 2 holds positions 41–70: 0.50 is its own position 51, and 0.45
     five pages earlier — a resume that dropped the owner on the chapter's
     first page would answer 41 both times */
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
