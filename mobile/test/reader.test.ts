/// <reference types="node" />
import assert from 'node:assert/strict'
import test from 'node:test'
import type { Locator } from 'react-native-readium'
import type { ReaderAnnotation } from '../../shared/reader.ts'
import {
  annotationPlaceLabel,
  bookmarkAtLocator,
  buildDecorations,
  locatorKey,
  parseLocator,
  positionLabel,
  sameLocator,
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

test('an annotation place names a chapter for an EPUB and a page for a PDF', () => {
  const positions = [
    locator('ch1.xhtml', 1),
    locator('ch1.xhtml', 2),
    locator('ch2.xhtml', 3),
  ]
  const row = annotation('row', { cfi: JSON.stringify(locator('ch2.xhtml', 3)) })

  assert.equal(annotationPlaceLabel(row, positions, 'epub'), 'Ch. 3')
  assert.equal(annotationPlaceLabel(row, positions, 'pdf'), 'p. 3')

  const desktop = annotation('desktop', { dialect: 'cfi', cfi: 'epubcfi(/6/4!/4/2)' })
  assert.equal(annotationPlaceLabel(desktop, positions, 'epub'), 'Desktop')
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
