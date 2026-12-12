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
  locatorForCfi,
  locatorKey,
  parseLocator,
  positionIndexForLocator,
  positionLabel,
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
