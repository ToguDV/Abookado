# ADR-0087 — A position carries the chapter it sits in, and an ordinal is not the chapter

**Status** Accepted · 2026-12-12 · the phone's writer retired by ADR-0095 · supersedes the
limitation ADR-0084 records as *what is not fixed*

**Context.** Both readers now resume by chapter (ADR-0084, ADR-0086), and on the phone that
chapter is `section`: a spine ordinal. The ordinal is **derived**, not read off the spine —
`readingOrderForPositions` (ADR-0077) names the distinct resources *the positions list reports*,
because Readium exposes no separate spine list. A spine item the list skips — an entry whose
stored length yields no position under `ceil(storedBytes / 1024)`, or one the spine lists twice,
which the derived order dedupes — moves every later ordinal down by one. `resumeTargetFor` then
answers a resource that *is* placeable, so nothing falls back: the saved `section` is confidently
one chapter ahead and no client can tell. The probe is a spine of `a, b, c, d` where `c` reports no
positions: the list is `a, b, d`, a stored `section: 2` names `d`, and the reader opens a chapter
past the one the owner was reading.

The material that does cross was already on the wire for a locator row and for annotations, but
never for progress: the chapter's **resource**. The two clients write it in the form each engine
has it — foliate a zip-root path from its section id (`OEBPS/text/chapter-3.xhtml`), Readium the
absolute URL its locator reports (`file:///data/user/0/…/OEBPS/text/chapter-3.xhtml`) — and
neither form is the other's string. `locatorSectionIndex` (ADR-0086) already matches those two
forms for annotations, and that is the rule a resume needed.

**Decision.**

- **`href` joins the position on the wire.** `ReadingProgress` and `SaveProgressRequest` carry
  `href?: string`, documented as the resource of the chapter the writer placed the row in, in the
  form its own engine has it. Migration **17** adds `alter table progress add column href text` to
  the server; the phone's SQLite schema reaches **4** with `href TEXT` on `position`, added through
  the file's `hasColumn` pattern so a device that already has the database gains the column rather
  than a second shape.
- **Each writer names the chapter in the form it has.** The web writes
  `mounted.book?.sections[section]?.id` — foliate's zip-root href — and omits it for a PDF, whose
  sections are numbered pages and whose `section` is already the page. The phone writes
  `hrefWithoutFragment(locator.href)` on every capture, so a PDF row carries its one resource
  harmlessly.
- **The row's href is the winning write's, NULL included.** The upsert assigns `href` exactly as it
  assigns `cfi`, so a winning write that carries none clears it: a stored href on a row another
  write has moved would name a chapter the position no longer points at. An older capture
  (`applied: false`) writes nothing, so the stored href stands. The route bounds it at 2048
  characters, cleans it like `cfi`, and omits it when blank.
- **A reader matches the href as a resource, never as a string.** `resumeTargetFor` takes the
  candidates whose href decodes to the same resource as the saved one: both percent-decoded, query
  and fragment stripped, a leading `./` or `/` dropped, compared exactly and then by suffix at a
  **path boundary** — `chapter2.xhtml` is the tail of `text/chapter2.xhtml`, never of
  `text/notchapter2.xhtml`. The href beats `section`: it survives a list whose ordinals shifted.
- **A resource the list does not report falls back to the fraction, not to the ordinal.** That is
  the case the ordinal is wrong about; `nearestPositionToFraction(positions, fraction)` answers,
  and the reader lands inside the book rather than one chapter past the chapter named. A row with
  no href keeps the ordinal exactly as before. A PDF keeps it either way: its every position is one
  resource, so an href places nothing there.
- **Nothing else moved.** The capture ordering, the forward-only guard, the tombstone rules, the
  arming rules that make an opening not a capture (ADR-0072, ADR-0085) and the offline queue's
  semantics are untouched. The queue stores the whole request as JSON, so it carried the new field
  without a change; the phone's position row keeps it, so a library row this device adopts does not
  lose its chapter.

**Rejected.**

- **Store the spine index and a spine list beside it.** A list of resources on every row is the
  book's spine by another name: it duplicates what the file already says, it is a second thing to
  keep in step when a book is replaced, and a reader still has to match the strings the two
  engines write. One href names one chapter on its own.
- **Normalise the two forms on the server.** The server never opens a book: its whole contract with
  a position is that the string is opaque and the row is a row. Resolving `OEBPS/text/ch3.xhtml`
  against Readium's absolute URL would mean parsing a publication's manifest inside a route —
  exactly the coupling ADR-0021 and ADR-0066 kept out.
- **Trust `section` and let the ordinal be right.** It cannot be: the derived order is built from
  what the positions list reports, and Readium does not report a spine item it gives no positions.
  A number that is confidently wrong is worse than a resource that is honestly absent.
- **Send a hash of the chapter's text, or its title.** A title is not an identity (two chapters may
  share one, and a translation never matches), and text hashing reads the whole resource for a
  question the path already answers.
- **Rewrite the phone's old rows.** Rows written before this branch have no href and keep working
  through `section` and the fraction; they gain the field the next time the owner moves in that
  book.

**Consequences.**

- A position written by either client names its chapter in a form the other can match, so a resume
  no longer depends on the positions list covering the spine one entry to one. The shift ADR-0084
  could only record is closed for a row that carries an href, and a row that does not keeps the
  known, bounded fallback.
- The ordinal stays, as the fallback for a legacy row and for a PDF, and keeps its ADR-0077 caveat
  with it: nothing here makes a derived number equal to a spine index.
- `server/reader.progress.test.ts` pins four: an href round-trips through `GET`; a write that omits
  it leaves no href on the row; a refused older capture keeps the stored one; a winning write that
  omits it clears it — plus the 2048-character bound. `mobile/test/reader.test.ts` pins four under
  `/* ---- resuming -- */`: a web-written zip-root href matching a position whose own href is the
  device's absolute path (percent-decoded, fragment and query stripped, and never across a `/`
  boundary), the `a, b, c, d` spine whose `c` reports no positions answering by the fraction and
  never `d`'s first position, the same row without an href still answering by the ordinal, and a
  PDF keeping its page whatever href it carries.
- **What is not fixed: the ordinal is still derived.** A row with no href — every row written
  before migration 17, and every write from a client that has not been updated — still resumes by a
  number the positions list can shift. It is corrected the next time that book is read by a client
  that writes the field.
- **What is not fixed: no positions is still no target.** The href names the chapter, and the
  phone still has to name a *position* in it for `goTo`; a publication whose positions have not
  computed, or computed to none, opens at its start whatever href the row carries. That is
  ADR-0084's first fallback, unchanged here.
