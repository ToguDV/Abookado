# ADR-0025 — The app reuses the sheet; a gap is an extension, not a fork

**Status** Accepted · 2026-11-30

**Context.** `LibraryScreen` shipped a grid of `BookCard` while `Shelf`, `SpineShelf`, `BookCover`
and `CoverArt` were already registered and unused by any screen. Nothing in the docs said which
one the library should be, so the app answered by writing its own markup, and the sheet's shelf
became catalogue-only by accident. The same trap is available for every one of the ~48
components: a new agent opens `app/`, does not recognise the piece it needs, and composes a
near-copy that then drifts.

The question also forced an answer on *why* the grid, so it is written down here instead of being
rediscovered: the library needs search, filters, `needsReview`, the extracted EPUB cover and a
shape that holds 5,000 books. `Shelf` is a fixed-height horizontal scroller with generated covers
only; `SpineShelf` is a single-selection showpiece where opening takes two clicks. Neither is a
browser. That is a reason to extend them, not a licence to ignore them.

**Decision.**

- **Reuse first.** Every screen in `app/` is assembled from `src/components/`. Before writing
  markup, read the component table in `README.md` and the sheet.
- **Extend second.** A missing prop, slot, variant or state is an edit to the existing component
  plus its specimen. `Shelf` gaining a real cover is the intended move; a second shelf is not.
- **Compose third.** An arrangement that belongs to one screen stays in `app/` and is built from
  the components that exist — `BookCard` wraps `LibraryCover`, `FileBadge`, `Badge`; it is not a
  rival `BookCover`.
- **Ask before creating.** A new component needs the user's agreement, with what is missing, why
  the existing one cannot carry it and what it costs. Silence is not agreement.
- **The grid stays the library layout** and `Shelf` is the shape for a continue-reading rail, not
  a replacement for the grid. Wiring the shelf in is a separate feature with its own branch.

**Consequences.**

- `src/` and `app/` stay one visual system: a token, a variant or an a11y fix lands once.
- A component in the catalogue that no screen mounts is now a smell to justify, not a default.
- Extending a shipped component is more expensive per change than writing a private copy — that is
  the cost accepted, because the copy drifts and the specimen does not.
- The rule is enforced by review: `AGENTS.md` (hard invariant + procedure) and
  `docs/CONVENTIONS.md` § 1 rule 11.
