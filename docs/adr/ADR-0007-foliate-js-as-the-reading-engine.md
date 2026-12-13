# ADR-0007 — `foliate-js` as the reading engine

**Status** Accepted · 2026-11-29

**Context.** `epub.js` is the obvious default and it is dead: last npm release `0.3.93` in
February 2022, 519 open issues, and both Foliate 3.0 and KDE's Arianna migrated off it. Alternatives
evaluated: `foliate-js`, `@readium/navigator`, `@prose-reader/core`, `@likecoin/epub-ts`.

**Decision.** `foliate-js`, vendored at commit `78914aef`, MIT.

**Consequences.**
- Wins on *one surface for both formats*: its `pdf.js` module plugs pdf.js into the same paginator,
  so EPUB and PDF share the reader UI and one position model. Readium meant two readers and two
  models to reconcile — unacceptable for a one-person project.
- No TypeScript: zero `.d.ts` across 240 files, so we own a shim and keep it out of `tsc`.
- No releases or tags: pin by commit SHA, never by semver range.
- No React: the glue is ours (~200–300 lines for a real reader).
- Small community (1.1k stars) but readable MIT source, so forking is an option.
- Rejected: `epub.js` (abandoned), `@likecoin/epub-ts` (24 stars, one org, inherits the epub.js
  iframe model), `@prose-reader/core` (v47, solo, no React package), `@readium/navigator` (correct
  but heavy conceptual surface for a single user).
