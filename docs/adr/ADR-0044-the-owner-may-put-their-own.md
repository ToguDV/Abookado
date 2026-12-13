# ADR-0044 — The owner may put their own image on a jacket, and the file's cover stays underneath

**Status** Accepted · 2026-12-01 · the web half retired by ADR-0064

**Context.** A cover came from exactly one place: the EPUB's own image, extracted at import, or
nothing — in which case `BookCover` drew the generated jacket from a tone and a motif. That is a
good fallback and a poor ceiling: a PDF or an AZW3 has no extracted cover at all (ADR-0019,
narrowed by ADR-0026), an EPUB's cover is sometimes a title page rather than artwork, and a shelf
is a visual object the owner looks at every day. The owner could rename the book and fix its
genres; the one thing on the shelf they could not touch was the picture.

The pieces were already there. `BookCover` takes a `coverSrc` and keeps the generated art behind
it, the `/cover` route serves bytes with an `ETag`, and the dialog that already edits a book is
one form. What was missing was a place to put the owner's bytes, a way to say "this one, not the
file's", and a cache key that can change — the service worker caches a cover forever under one
address on the stated ground that a cover is immutable per book id.

**Decision.**

- **Two cover slots, not one.** Migration 10 adds `custom_cover_path`, `custom_cover_mime` and
  `cover_version`. The image extracted at import stays where it is; the owner's image lives beside
  it, named `covers/<book-hash>-<image-digest>.<ext>`. The cover route answers the owner's image
  when there is one and the file's otherwise, so **removing the image brings the file's cover
  back** — nothing the importer found is ever destroyed by an edit.
- **The image is its own resource.** `PUT /api/books/:id/cover` (multipart, one part) and
  `DELETE /api/books/:id/cover`, both answering `{ book }`, exactly like the PATCH beside them.
  Both are session-guarded and both are online-only: the catalogue is not queued offline, and a
  picture is not the place to invent that.
- **The bytes decide, and they have their own ceiling.** `imageType()` already sniffs JPEG, PNG,
  GIF and WebP for the importer; the route reuses it and a declared `Content-Type` or file name
  is never trusted. `MAX_COVER_MB` (8 by default) is applied as a **per-request** `fileSize`
  limit, so the 200 MB book ceiling never reaches a cover. A non-image is `415
  unsupported_image`, not the importer's `unsupported_format`: the client's sentence differs.
- **The image is applied when it is chosen, not on Save.** The edit dialog's Save keeps meaning
  "these fields, together"; the cover has its own control that uploads at once, shows the picked
  file through a `blob:` URL while the request is in flight, and patches the shelf and the drawer
  with the `book` the answer carries. Cancel then cannot silently discard a picture the owner
  watched appear — the ordinary media-editor contract, and one request instead of a compound one
  where the second half can fail after the first was accepted.
- **The jacket's version is in the URL.** `BookSummary` gains `coverVersion` (0 is the imported
  cover) and `coverCustom` (`hasCover` keeps meaning "there is a jacket" — that fact did not
  change). Every server-side replacement or removal bumps the version, and the client requests
  `/api/books/<id>/cover?v=<version>`; the `ETag` carries it too, so an `If-None-Match` from
  before the replacement is answered `200`, not `304`.
- **The worker's cache-first rule survives by keying on that address.** `public/sw.js` still
  answers a cover from the cache and never from the network when it has it, but a new version is a
  new key — which is the only way a replacement can ever be seen on a controlled page. The entry
  the book no longer asks for is deleted in the same pass, or a library edited often would keep
  every image it ever had.
- **No new component.** The control is `BookCover` (the preview, with the same fallback it always
  had), `Button` and a hidden `<input type="file">` inside `EditBookDialog`; the sheet gains no
  specimen because no visual primitive was added (ADR-0025's order: extend, compose, create).
- **Deleting a book deletes both images**, and a replaced image is unlinked after the new file is
  on disk and the row points at it. The image's own digest makes re-picking the same picture a
  rewrite of one path rather than an orphan.

**Rejected.**

- **Overwriting `cover_path`.** One column, less code, and removing a bad image would have to
  re-extract from the file — cheap for an EPUB, a full render for a PDF (which the importer does
  not do at all) and a MOBI parse for an AZW3. The file's cover is a fact from import; an edit
  should cover it, not erase it.
- **Network-first covers in the worker.** Then every shelf load asks the VPS for sixty images, and
  an offline cover that was saved would stop being served from the cache — the wrong trade in both
  directions. A versioned address costs one string in the wire type.
- **Cropping or downscaling on the server.** The UI already crops with `object-cover`, and any
  real image processing means `sharp` (native, hundreds of MB of build) on a 2 GB VPS. The ceiling
  and the sniff are the server's whole job.
- **Staging the file until Save.** It reads as one gesture and behaves as two writes with no way to
  order them honestly; a cover that uploaded and a title that failed would need a third state in a
  dialog. The cover is a resource, so it gets a resource's verbs.
- **A cover picker component in `src/`.** A file field with a preview is an arrangement of an
  image, a button and an input, not a new control; `Dropzone` stays the importer's, because
  teaching it image formats would put a second contract on one component. If a screen besides the
  edit dialog ever needs one, it earns a component then.
- **Snapshotting the image in `localStorage`.** The cover cache is the worker's (ADR-0031); an
  image is bytes, and bytes in `localStorage` are a quota. An offline cover that was never cached
  falls back to the generated jacket, which is exactly what `BookCover` was built for.

**Consequences.**

- An owner image is at most `MAX_COVER_MB`, four formats, sniffed; the shelf re-renders as soon
  as the answer lands because the URL changed, and a reload proves the version came from SQLite.
- The catalog copy on the device (`localStorage`) now carries the two new fields; a copy written
  before this ADR has neither and reads as version 0 / not custom, which is what an imported cover
  is.
- The worker still never caches `/api/*` except covers, and its cache is still pruned by
  `activate`; the only new rule is that one pathname holds one version.
- **Measured, and by which test.** `server/books.test.ts` *the owner may put their own image on a
  book, and take it back off* uploads a GIF over an imported PNG, reads it back with its `ETag`,
  proves the imported file is still on disk, replaces it (the previous image is gone, the version
  moved), removes it (the file's PNG is answered again) and removes it a second time (no new
  version); *a book the file left bare* covers the no-cover fallback; *a cover must be an image,
  and under its own ceiling* covers `415` and the per-request `413`. `e2e/app.spec.ts` *the owner
  can replace a cover and put the imported jacket back* does it through the real dialog and asserts
  the shelf card, the drawer and the response version, then reloads.
