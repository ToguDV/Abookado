# ADR-0018 — Imports are parsed locally, stored by hash, and never trusted

**Status** Accepted · 2026-11-29 · narrowed by ADR-0042

**Context.** The catalogue needs one thing above all: when a file is dropped in, it appears with
the title and author the file claims, and it is obvious when the file claimed nothing. Real files
in the library settle the rest: EPUBs up to 65 MB, PDFs up to 89 MB, an AZW3, cover images from
300 KB to 2 MB, metadata that is sometimes an id, sometimes a path, and PDFs whose outline entries
outnumber the Info dictionary 167 to 1.

**Decision.**

- **Format comes from magic bytes**, never from the extension or the declared MIME type: `%PDF-`,
  `BOOKMOBI`, or a ZIP whose `mimetype` entry is exactly `application/epub+zip`.
- **Own parsers, no dependencies.** A minimal ZIP reader (central directory + `inflateRaw`), a
  tolerant XML reader for `container.xml` and the OPF, PDF `/Info` (with XMP as fallback), and the
  PalmDB/MOBI/EXTH header for AZW3. On a 2 GB box, loading a 65 MB archive or a 89 MB PDF into a
  parser is the failure mode to avoid; these read only the entries and windows they need.
- **Metadata is best effort, and the gap is visible.** Missing title → the file name, with
  `title_source = 'filename'`; missing authors → an empty list. Either one sets `needsReview` in
  the API, so the owner knows what to fix instead of guessing later.
- **Files are content-addressed**: `data/books/<xx>/<sha256>.<ext>`, staged in `data/tmp/` on the
  same filesystem so the final move is a rename. The client file name is kept for display only;
  it never becomes a path. Uploading the same bytes twice returns the existing book with
  `duplicate: true` and writes nothing.
- **Covers only from EPUB**, resolved through manifest `cover-image`, then `<meta name="cover">`
  (id or path), then a `cover.*` name, then the base name anywhere in the archive. PDF page
  rendering on the server would need a full PDF engine for one thumbnail; PDF and AZW3 covers stay
  generated from the palette on the client.
- **Authors are many-to-many** (`book_author` with `position`), a deliberate change from the
  single `author_id` in the planned model: the first real upload had two authors, and dropping the
  second silently is data loss. `person` stays canonical (`name`, `sort_name`).
- **Deletes are hard**, and remove the row, the bytes, the cover, then prune any `person`/`tag` row
  left unreferenced. There is no trash to restore from, and with a single owner there is nobody to
  ask.
- **Upload limits are configuration**, not code: `MAX_UPLOAD_MB` (200 by default), enforced by
  `@fastify/multipart` while streaming, with `413` before anything touches the database.

**Consequences.**

- Import costs one hash pass and a few small reads; in the real book, a 65 MB EPUB imported in
  ~0.5 s and the process stayed at ~137 MB RSS.
- A PDF whose Info object lives inside a compressed object stream is read as "no metadata" even if
  a title exists there. That is honest and flagged, not silently wrong; a real PDF parser is the
  upgrade path.
- EPUB 2 metadata is sometimes an image path relative to the wrong directory; the base-name
  fallback exists because one real book needed it.
- `GET /api/books/:id/file` is still missing, so books can be imported and browsed before the
  reader can open them. That is the next delivery, not an oversight.
