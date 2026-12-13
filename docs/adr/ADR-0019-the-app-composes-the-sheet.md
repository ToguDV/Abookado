# ADR-0019 — The app composes the sheet, with the real jacket on top

**Status** Accepted · 2026-11-29 · its client-side filtering is replaced by ADR-0039

**Context.** The catalogue API existed and `app/` was still a signed-in placeholder. The screen
had to show imported books, accept drops, edit metadata and delete, without growing a second
visual language or pretending the reader exists. It also forced two design-system questions:
`SearchField` kept its own state and `Dropzone` threw away the `File`, both of which the app
needs as a consumer, and the library has EPUB covers on disk while the sheet draws every cover
from the palette.

**Decision.**

- **No router.** One authenticated screen is not a route table. `App` renders the session gate,
  then `LibraryScreen`; overlays (import, edit, delete, details) are state, not URLs. A router
  arrives when a URL has to mean something (a book being read).
- **The generated jacket stays the fallback.** `LibraryCover` draws `CoverArt` from a tone/motif
  derived from the book's identity, then paints the server's cover image over it when
  `hasCover`. If the image 401s, 404s or never loads, the generated jacket is already there — no
  empty box, no layout shift. This narrows ADR-0004: *external* images were the thing to avoid;
  a same-origin image extracted from the book itself is the book's own cover.
- **Upload progress needs XHR.** `fetch` cannot report upload progress and a 65 MB EPUB over a
  network is exactly when it matters. Uploads run **one at a time** (the server hashes and parses
  each file), cancellable per file, and closing the panel aborts the queue.
- **Filtering and search are client-side.** The list is one request for the whole library; the
  screen filters by format, `needsReview` and a diacritic-insensitive search over title, authors
  and subjects. A single personal library does not need server-side query endpoints yet.
- **Editing sends the whole metadata set.** `PATCH` replaces authors and subjects rather than
  merging, so the form is the truth and the API has no partial-list edge cases. An empty title is
  rejected, an empty author list is allowed (and flags the book for review again).
- **Deleting asks once, then forgets.** A confirm dialog names the book and says it cannot be
  undone, because the server has no trash. The optimistic UI is not optimistic: the row goes away
  only after the server answers.
- **The design system grows only where the app needs it:** `SearchField` is now
  controlled/uncontrolled (`value`, `defaultValue`, `onChange`) like every other input;
  `DroppedFile` carries the browser `File`; `.azw3` joined EPUB/PDF in the dropzone and
  `BookFormat`. Each has its specimen behaviour unchanged.

**Consequences.**

- The library screen is `app/screens/LibraryScreen.tsx` plus small components; the sheet stays the
  visual contract and is not mounted by the app.
- Reading is visibly absent: the detail drawer says so instead of showing a dead button.
- Without a router, opening a book cannot be linked to or survive a reload. That is deliberate
  until the reader exists, and it is the first thing to change when it does.
- A 5,000-book library would make the client-side filter and the single list request the wrong
  shape; the pagination endpoint is a later, measurable decision.
