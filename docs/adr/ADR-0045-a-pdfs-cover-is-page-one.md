# ADR-0045 — A PDF's cover is page one, painted by the renderer the reader already ships

**Status** Accepted · 2026-12-02

**Context.** ADR-0019 made the generated jacket the fallback and ADR-0026 painted the file's own
cover over it; ADR-0044 gave the owner a way to put an image on a book that had none. That last
one was the stated ceiling for a PDF: `server/import/pdf.ts` answers `cover: null` because a PDF
has no cover *object* — page one is the cover, and the only way to see it is to paint it. Every
file manager on a Linux desktop shows that picture, because a thumbnailer rasterises page one with
poppler. The library showed a lettered rectangle with the book's initials instead, for exactly the
format whose covers are usually the artwork.

The `BACKLOG.md` entry that kept this out said the price was "shipping a renderer to the import
path". That was true while the alternative was a server-side rasteriser: `poppler-utils` on the
VPS, `sharp`/`canvas` in the build, or `pdftoppm` run over whatever an untrusted file contains, on
one core with 2 GB. It stopped being true when the reader landed: ADR-0021 vendored pdf.js under
`public/vendor/foliate-js/`, ADR-0033 taught it to read a PDF by byte range from the authenticated
file route, and ADR-0044 gave the app a place to put an image and a versioned address to serve it
from. The renderer is on the device, in the browser, on the reader's own CPU.

**Decision.**

- **The picture is drawn in the client, and only the picture is new.** `app/lib/pdfCover.ts` opens
  the book over the same range source the reader uses (`openPdfRange`), paints page one into a
  canvas at 640 px wide (900 px tall at most, scale capped at 2), and encodes a JPEG at quality
  0.85. Nothing is added to `server/`: a PDF still imports with `cover: null`, and the importer's
  "scanning, not parsing" rule survives untouched.
- **The bytes land in the slot ADR-0044 already owns.** The JPEG goes through
  `PUT /api/books/:id/cover`, so the file is sniffed, `cover_version` bumps, the shelf and the
  drawer patch from the answer, the worker's cover cache keys on the new address, and **Remove
  image** returns the generated jacket. No third storage slot, no migration, no new route.
- **`coverCustom` stays what it means: "the owner's image".** A painted page is an image the
  owner asked the app to keep, and every control that already acts on that image acts on it
  correctly. A provenance flag ('file' | 'rendered' | 'owner') would buy a caption and cost a
  migration and a wire change; `EditBookDialog` says the picture came from page one with a button
  instead ("Use page 1").
- **Two ways in, one code path.** Importing a PDF with no cover paints page one in the background
  (`LibraryScreen`, silent on failure — the generated jacket is already on screen). The edit
  dialog's **Use page 1** button paints it on demand, which is the only route for a PDF that was
  shelved before this existed; it reuses the dialog's own `chooseCover`, so it is uploaded,
  previewed and announced exactly like an image picked by hand. Renders are chained one at a time
  (`renderPdfCover`), so importing five PDFs does not paint five pages at once.
- **Nothing is downloaded whole.** The render asks for the windows page one needs, through
  `app/lib/reader/range.ts` — the same 64 KiB blocks and the same authenticated `Range` requests as
  the reader (ADR-0033). A 200 MB PDF costs a handful of windows for a thumbnail.
- **A page with nothing on it is refused.** The canvas's sampled luminance is checked for
  variance; a flat page (a blank separator, a scan that failed) returns `null` and the generated
  jacket stays, because uploading a white rectangle is worse than drawing the book's initials.

**Rejected.**

- **`pdftoppm` (or any rasteriser) on the server.** The honest version of the original objection:
  a deployment dependency on the VPS, a subprocess rendering untrusted input as the app user, and
  a CPU bill on one core at import time — for a picture the browser can draw while the upload
  dialog is still open.
- **pdf.js in Node for the import path.** `@napi-rs/canvas` is a native dependency which this
  project's `npm install` on a cheap VPS does not need, and the vendored engine is a browser ES
  module (`globalThis.pdfjsLib`, `document.createElement('canvas')`).
- **Extracting the embedded image stream instead of rendering.** A `/DCTDecode` stream *is* a
  JPEG, and `server/import/pdf.ts` could pull the biggest one on page one in ~60 lines. It works
  for a scanned cover and returns a logo or nothing at all for a vector one — the PDFs whose
  covers matter most, like a typeset title page, are exactly the ones it fails.
- **A third storage slot for "derived" covers.** The file's cover is a fact from import and the
  owner's image is an edit; a painted page is the app doing the edit. Two slots, one meaning each,
  is the model that keeps **Remove image** teachable.
- **Rendering at import on the server, in the upload request.** It would put a canvas render inside
  the one request the client watches with a progress bar, and the browser is already there.
- **A specimen in the sheet.** No visual primitive changes: `BookCover` takes a `coverSrc` and
  always did (ADR-0019). The new control is a `Button` in an existing dialog.

**Consequences.**

- A PDF shows its own artwork, and the space a jacket used to fill with initials is a picture for
  free — no new dependency, no new server code, no new bytes on disk beyond a ~120 KB JPEG per PDF.
- The first PDF import after a cold start downloads pdf.js (~1 MB) and its worker; after that the
  worker's `staleWhileRevalidate` has both, and saving the book warms the same files for offline
  (ADR-0036).
- An AZW3 still gets the generated jacket. A MOBI cover sits in an EXTH record's image index, which
  is a different problem and stays where the backlog puts it.
- A PDF whose page one is a title page now shows that title page, which is what the file says. The
  owner can replace it (ADR-0044) — the feature does not try to guess "artwork" from "first page".
- **Measured, and by which test.** `e2e/app.spec.ts` *a PDF gets its cover from page one* imports a
  real generated PDF through the dialog, waits for `cover?v=1`, fetches that address and asserts a
  `200` of `image/jpeg` over 2 KB, then removes the image from the edit dialog (the drawn jacket,
  no `img` at all — a PDF has no file cover underneath) and presses **Use page 1** to get `v=3`
  through the same path. *a PDF is opened by ranges* waits for the painted cover before it counts
  windows, so its assertion is about the reader. *a saved PDF opens with the network off* deletes
  the pdf.js entries from the caches first, so what it proves is still the save's warming and not
  the import's render.
