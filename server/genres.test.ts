import assert from 'node:assert/strict'
import { test } from 'node:test'
import { GENRES, type Genre } from '../shared/books.ts'
import { genresFromSubjects } from './import/genres.ts'

const inGenreOrder = (genres: Genre[]) => {
  const expected = GENRES.filter((genre) => genres.includes(genre))
  assert.deepEqual(genres, expected, 'not in GENRES order')
  return genres
}

test('reads a BISAC path as its segments and answers in GENRES order', () => {
  assert.deepEqual(genresFromSubjects(['Fiction / Fantasy / Epic']), ['fiction', 'fantasy'])
})

test('a compound subject never leaks its parts into a broader genre', () => {
  const scienceFiction = genresFromSubjects(['Science Fiction'])
  assert.ok(scienceFiction.includes('science-fiction'))
  assert.equal(scienceFiction.includes('science'), false)
  assert.deepEqual(scienceFiction, ['fiction', 'science-fiction'])

  assert.deepEqual(genresFromSubjects(['Science']), ['science'])

  const historical = genresFromSubjects(['Historical fiction'])
  assert.ok(historical.includes('historical-fiction'))
  assert.equal(historical.includes('history'), false)
  assert.deepEqual(historical, ['fiction', 'historical-fiction'])

  assert.deepEqual(genresFromSubjects(['History']), ['history'])
})

test('a juvenile subject is children fiction, not just fiction', () => {
  assert.deepEqual(genresFromSubjects(['Juvenile Fiction']), ['fiction', 'children'])
})

/* one meaning, three spellings: the answer must not depend on which one a file used */
test('nonfiction never also reads as fiction', () => {
  assert.deepEqual(genresFromSubjects(['Nonfiction']), ['nonfiction'])
  assert.deepEqual(genresFromSubjects(['Non fiction']), ['nonfiction'])
  assert.deepEqual(genresFromSubjects(['Non-fiction']), ['nonfiction'])
  assert.deepEqual(genresFromSubjects(['NONFICTION']), ['nonfiction'])

  assert.deepEqual(genresFromSubjects(['Juvenile Nonfiction']), ['nonfiction', 'children'])
  assert.deepEqual(genresFromSubjects(['Nonfiction / Biography']), ['nonfiction', 'biography'])
})

test('fiction keeps the compound genres it belongs to', () => {
  assert.deepEqual(genresFromSubjects(['Fiction']), ['fiction'])
  assert.deepEqual(genresFromSubjects(['Juvenile Fiction']), ['fiction', 'children'])
  assert.deepEqual(genresFromSubjects(['Science Fiction']), ['fiction', 'science-fiction'])
  assert.deepEqual(genresFromSubjects(['Historical Fiction']), ['fiction', 'historical-fiction'])
})

test('reads biography and self-help from their common spellings', () => {
  assert.deepEqual(genresFromSubjects(['Autobiography']), ['biography'])
  assert.deepEqual(genresFromSubjects(['Self-help']), ['self-help'])
  assert.deepEqual(genresFromSubjects(['Self Help']), ['self-help'])
})

test('junk, blanks and unknown subjects yield nothing and never throw', () => {
  assert.deepEqual(genresFromSubjects([]), [])
  assert.deepEqual(genresFromSubjects(['', '   ', '!!!', 'Unknown Subject', '????']), [])
  assert.deepEqual(genresFromSubjects([' / / ', '|;,.\\']), [])
})

test('repeats, whether a duplicate subject or a repeated segment, collapse', () => {
  assert.deepEqual(
    genresFromSubjects(['Fiction', 'fiction', 'FICTION', 'Fiction / Fantasy', 'Fantasy']),
    ['fiction', 'fantasy'],
  )

  assert.deepEqual(
    inGenreOrder(genresFromSubjects(['Horror / Horror', 'Horror'])),
    ['horror'],
  )
})

test('more than five matches are capped at five, keeping GENRES order', () => {
  const genres = genresFromSubjects([
    'Fiction / Fantasy / Mystery / Thriller / Romance / Horror / Poetry',
  ])

  assert.equal(genres.length, 5)
  assert.deepEqual(genres, ['fiction', 'fantasy', 'mystery', 'thriller', 'romance'])
  assert.equal(new Set(genres).size, genres.length)
})

test('every answer is a genre from the closed set, and nothing else', () => {
  const genres = genresFromSubjects([
    'Fiction',
    'Science Fiction',
    'Fantasy',
    'Mystery',
    'Thriller',
    'Romance',
    'Horror',
    'Historical fiction',
    'Poetry',
    'Drama',
    'Biography',
    'History',
    'Philosophy',
    'Science',
    'Technology',
    'Business',
    'Self-help',
    'Reference',
    'Juvenile Fiction',
    'Nonfiction',
  ])

  for (const genre of genres) assert.ok(GENRES.includes(genre), genre)
  assert.equal(new Set(genres).size, genres.length)
})
