import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { BookSummary } from '../shared/books.ts'
import { insertBook, listBooks } from './catalogue/repository.ts'
import { openDatabase } from './db.ts'

/**
 * `useLibrary` keeps a copy of the server's search rule for a freshly imported
 * book it places on the shelf before the next query (ADR-0039). The server's
 * `book_search` keeps title, authors and tags in separate columns joined by
 * newlines, so a phrase cannot match across a field boundary (ADR-0046); the
 * client copy has to agree, or the new book appears on a shelf the server
 * query excludes.
 */
test('the client shelf predicate agrees with the server query', async () => {
  /* imported by URL, not a static specifier: `tsconfig.server.json` has no DOM
     lib, and the client module's own graph pulls in its browser `fetch` layer */
  const clientModule = new URL('../app/lib/useLibrary.ts', import.meta.url).href
  const { matchesQuery } = (await import(clientModule)) as {
    matchesQuery: (book: BookSummary, query: { q: string }) => boolean
  }
  const db = openDatabase(':memory:')

  try {
    const alpha = insertBook(db, {
      title: 'Alpha',
      authors: ['Beta'],
      format: 'epub',
      path: 'books/alpha.epub',
      size: 1024,
      hash: 'hash-alpha',
      originalName: 'alpha.epub',
      language: 'en',
      coverPath: null,
      coverMime: null,
      titleSource: 'file',
      subjects: [],
      genres: [],
      now: 1,
    })

    const something = insertBook(db, {
      title: 'Something',
      authors: ['Grace', 'Lovelace'],
      format: 'epub',
      path: 'books/something.epub',
      size: 1024,
      hash: 'hash-something',
      originalName: 'something.epub',
      language: 'en',
      coverPath: null,
      coverMime: null,
      titleSource: 'file',
      subjects: ['Body-Mind-Spirit'],
      genres: ['science-fiction'],
      now: 2,
    })

    const other = insertBook(db, {
      title: 'Other',
      authors: ['Nobody'],
      format: 'epub',
      path: 'books/other.epub',
      size: 1024,
      hash: 'hash-other',
      originalName: 'other.epub',
      language: 'en',
      coverPath: null,
      coverMime: null,
      titleSource: 'file',
      subjects: ['Alpha'],
      genres: ['history'],
      now: 3,
    })

    /* a tag row could name a genre outside the closed set (ADR-0038): the
       summary drops it, so the index cannot keep it searchable either */
    const legacy = insertBook(db, {
      title: 'Unclassified',
      authors: ['Anon'],
      format: 'epub',
      path: 'books/legacy.epub',
      size: 1024,
      hash: 'hash-legacy',
      originalName: 'legacy.epub',
      language: 'en',
      coverPath: null,
      coverMime: null,
      titleSource: 'file',
      subjects: [],
      genres: [],
      now: 4,
    })
    db.prepare("insert into tag (name, kind) values ('western', 'genre')").run()
    const western = db
      .prepare("select id from tag where name = 'western' and kind = 'genre'")
      .get() as { id: number }
    db.prepare('insert into book_tag (book_id, tag_id) values (?, ?)').run(legacy.id, western.id)

    const summaries = new Map<number, BookSummary>(
      listBooks(db, { limit: 60 }).books.map((book) => [book.id, book]),
    )
    const summary = (id: number) => {
      const found = summaries.get(id)
      assert.ok(found)
      return found
    }

    const agrees = (id: number, q: string): boolean => {
      const server = listBooks(db, { q, limit: 60 }).books.some((book) => book.id === id)
      const client = matchesQuery(summary(id), { q })
      assert.equal(client, server, `client and server disagree on q="${q}"`)
      return server
    }

    /* a phrase cannot cross title/author, author/author or tag/tag boundaries */
    assert.equal(agrees(alpha.id, 'alpha beta'), false)
    assert.equal(agrees(alpha.id, 'alpha bet'), false)
    assert.equal(agrees(something.id, 'grace lovelace'), false)
    assert.equal(agrees(other.id, 'alpha history'), false)

    /* each field on its own still matches, including both hyphen spellings */
    assert.equal(agrees(alpha.id, 'alpha'), true)
    assert.equal(agrees(alpha.id, 'beta'), true)
    assert.equal(agrees(something.id, 'body mind spirit'), true)
    assert.equal(agrees(something.id, 'science fiction'), true)
    assert.equal(agrees(something.id, 'science-fiction'), true)

    /* a stored genre outside the set is not on the wire, so it is not a hit */
    assert.equal(agrees(legacy.id, 'western'), false)
  } finally {
    db.close()
  }
})
