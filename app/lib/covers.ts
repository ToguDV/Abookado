import type { BookSummary } from '../../shared/books.ts'
import type { LibraryBook, Motif, Tone } from '../../src/lib/books'

const TONES: Tone[] = ['moss', 'sage', 'mist', 'sand', 'stone', 'opal']
const MOTIFS: Motif[] = ['sun', 'ridge', 'arch', 'lines', 'window', 'crescent', 'dot', 'wave']

/**
 * The part of a catalogue book a jacket is drawn from: the identity, the format
 * and the position, whether or not the copy on this device knows its genres.
 */
type CoverSeed = Pick<BookSummary, 'id' | 'title' | 'authors' | 'format' | 'progress'>

/**
 * The design system draws covers from a kit of tones and motifs. A real book
 * has no tone, so derive one from its identity: the same title always gets the
 * same jacket, and there is nothing to store.
 */
function seedOf(book: CoverSeed): number {
  let hash = 2166136261
  for (const char of `${book.id}:${book.title}`) {
    hash ^= char.charCodeAt(0)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}

export function coverBook(book: CoverSeed): LibraryBook {
  const seed = seedOf(book)

  return {
    id: String(book.id),
    title: book.title,
    author: book.authors.join(', ') || 'Unknown author',
    year: '',
    format: book.format,
    status: 'next',
    progress: 0,
    tone: TONES[seed % TONES.length],
    motif: MOTIFS[(seed >>> 8) % MOTIFS.length],
    pages: 0,
  }
}

/** The same jacket, carrying the position the server stored for this book. */
export function shelfBook(book: CoverSeed): LibraryBook {
  return { ...coverBook(book), progress: book.progress ?? 0 }
}
