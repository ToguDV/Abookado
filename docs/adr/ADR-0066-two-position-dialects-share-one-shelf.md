# ADR-0066 — Two position dialects share one shelf

**Status** Superseded by ADR-0095 · 2026-12-11

**Context.** The web reader stores foliate CFIs; the Android reader's Readium engine produces
locators — JSON with `href`, `type` and `locations`, meaningless to foliate and vice versa. One
`progress` row per book and one `annot` set per book (ADR-0022, ADR-0040) now have to hold
both writers without either client misreading the other's string as its own: the failures are
silent (a wrong restore, a highlight painted at a wrong passage) rather than thrown.

**Decision.**

- **`dialect` says how to read the string.** Migration 15 adds `dialect text not null default
  'cfi' check (dialect in ('cfi', 'locator'))` to `progress` and `annot`. The string stays in
  the `cfi` column either way — opaque to the server — and the dialect is part of the wire
  types in `shared/reader.ts`; omitted means `'cfi'`, which covers every row written before
  the column existed.
- **Each client paints only its own dialect.** The web reader filters locator annotations out
  of the list it loads and never paints them; the phone does the mirror image in
  `mobile/reader/readerLogic.ts` — CFI rows are listed, labelled *Created on the desktop
  reader*, and skipped by the decoration builder.
- **Convergence rides on the shared fields.** `fraction` and `section` mean the same thing in
  both dialects, and capture time already orders the writes (ADR-0023): the web resumes a
  locator progress with `goToFraction(saved.fraction)` after `init`, and the phone opens a CFI
  progress at the position nearest its fraction. The newest capture wins, as before
  (ADR-0040); the position *string* is never converted.
- **Format limits are stated, not papered over.** A PDF on Android opens through pdfium but is
  read-only — the Android PDF navigator exposes no selection — under the standing notice
  *PDFs are read-only on Android. Highlights and notes live in the desktop app*; bookmarks
  work in both formats. AZW3 is not read on Android at all: `ReaderRoute` answers *AZW3 can
  only be read on the desktop app*.

**Consequences.**

- What is lost, recorded as gaps 5–7 in `ARCHITECTURE.md`: PDF highlights/notes cannot be made
  on the phone; a highlight made in one engine is invisible — unpainted, and on the web even
  unlisted — in the other, though its row, excerpt, colour and note are all on the server;
  AZW3 stays desktop-only. Converting between a CFI and a Readium locator is a mapping nobody
  has built, and until one exists no client pretends the other's passage is shown.
- The server stays dialect-agnostic: it stores, orders and tombstones strings. All
  interpretation is client-side, under each reader's own guard (the web still resolves a CFI
  against its book before trusting it, ADR-0022).
- A dialect value outside the check constraint cannot be written; a future third engine is a
  new migration and a new value, not a reinterpretation of this one.
