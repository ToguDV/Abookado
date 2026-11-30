/**
 * Subjects are free text from the file; genres are the closed set in
 * `shared/books.ts`. This table is the only bridge between them: it reads a
 * segment of a subject and names the genres it implies. It never rewrites the
 * subjects themselves, so the imported list keeps what the file said.
 */

import { GENRES, type Genre } from '../../shared/books.ts'

/**
 * BISAC-style subjects arrive as paths: "Fiction / Fantasy / Epic" is one
 * subject string with three segments. Backslash appears in Windows-authored
 * metadata.
 */
const SEGMENT_SEPARATOR = /[/;|,\\]/

/**
 * Order inside the table does not matter: the result is sorted by `GENRES`.
 * Every rule is word-bounded, and the ones that would fire too eagerly are
 * anchored to the whole segment or excluded by a lookbehind.
 */
const RULES: ReadonlyArray<readonly [Genre, RegExp]> = [
  /*
   * The pair is exclusive in both directions: nonfiction is the word with its
   * prefix attached ("nonfiction", "non fiction", "non-fiction"), and fiction is
   * the word without that prefix. Without the lookbehind, "Juvenile Nonfiction"
   * would be fiction as well, and "Non fiction" would be both genres at once.
   */
  ['fiction', /(?<!\bnon[\s-]?)fiction\b/],
  ['nonfiction', /\bnon[\s-]?fiction\b/],
  ['fantasy', /\bfantasy\b/],
  ['science-fiction', /\b(?:science fiction|sci[\s-]?fi|space opera)\b/],
  ['mystery', /\b(?:mystery|mysteries|detective)\b/],
  ['thriller', /\bthrillers?\b/],
  ['romance', /\bromance\b/],
  ['horror', /\bhorror\b/],
  ['historical-fiction', /\bhistorical fiction\b/],
  ['poetry', /\b(?:poetry|poems?)\b/],
  ['drama', /\bdrama\b/],
  ['biography', /\b(?:biograph(?:y|ies)|autobiograph(?:y|ies)|memoirs?)\b/],
  /* word-bounded, so "historical fiction" never adds history */
  ['history', /\bhistory\b/],
  ['philosophy', /\bphilosophy\b/],
  /* anchored: "science fiction" must not also yield science */
  ['science', /^science$/],
  ['technology', /\b(?:technology|computers?|programming|engineering)\b/],
  ['business', /\b(?:business|economics|finance|management)\b/],
  ['self-help', /\b(?:self[\s-]?help|personal growth)\b/],
  ['reference', /\b(?:reference|encyclopedia|dictionary|handbook)\b/],
  ['children', /\b(?:juvenile|children|picture books?)\b/],
]

/** The most genres one book may carry, both here and in the PATCH schema. */
const GENRE_LIMIT = 5

/**
 * The genres a book's subjects imply, deduplicated, in `GENRES` order (so
 * fiction is always before fantasy) and capped. Pure: no I/O, no state.
 */
export function genresFromSubjects(subjects: string[]): Genre[] {
  const found = new Set<Genre>()

  for (const subject of subjects) {
    for (const raw of subject.split(SEGMENT_SEPARATOR)) {
      const segment = raw.toLowerCase().replace(/\s+/g, ' ').trim()
      if (!segment) continue

      for (const [genre, rule] of RULES) {
        if (rule.test(segment)) found.add(genre)
      }
    }
  }

  /* `GENRES` order is the canonical order, so filtering it is also the sort */
  return GENRES.filter((genre) => found.has(genre)).slice(0, GENRE_LIMIT)
}
