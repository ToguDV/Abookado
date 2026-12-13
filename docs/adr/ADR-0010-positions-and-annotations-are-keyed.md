# ADR-0010 — Positions and annotations are keyed by book id, never by format

**Status** Accepted · 2026-11-29

**Context.** The prototype stored reading position under a key derived from the file format
(`spike:pos:epub`). Opening a second EPUB restored the first book's CFI into it, and `epubcfi.js`
threw `setEnd: parameter 1 is not of type 'Node'` — the reader failed to open at all.

**Decision.** Every position and annotation row carries the book id. Nothing is keyed by format,
file extension, list index or slug.

**Consequences.** A corrupted restore is impossible by construction instead of by careful review.
The same rule applies to cached covers, offline blobs and annotation lookups.
