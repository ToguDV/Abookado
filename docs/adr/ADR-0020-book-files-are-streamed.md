# ADR-0020 — Book files are streamed from a guarded route, with a content-hash `ETag`

**Status** Accepted · 2026-11-29 · its ranges have a consumer in ADR-0033

**Context.** The catalogue could import a book but not give it back. Serving `data/books/`
as static files would expose the library without a session, and the reader needs a URL it
can fetch with the cookie. Downloading a 89 MB PDF also needs a validator and, eventually,
range support — pdf.js can request windows even though foliate-js currently asks for the
whole file (ADR-0014).

**Decision.**

- `GET /api/books/:id/file` sits behind the same session guard as the rest of the
  catalogue. The bytes are never mounted as a public directory.
- The **`ETag` is the stored SHA-256**, not a timestamp: the path is content-addressed, so
  the hash is a strong immutable validator. `If-None-Match` answers `304` before any file
  descriptor is opened.
- **One byte range per request.** `bytes=start-end`, `bytes=start-` and `bytes=-suffix` are
  answered with `206` + `Content-Range`; an unsatisfiable range is `416` with
  `Content-Range: bytes */<size>`. A malformed or multi-range header is ignored and the whole
  file is sent (`200`), which is valid and avoids `multipart/byteranges` for a client that
  never asks for it.
- **`If-Range` only compares the entity tag.** There is no `Last-Modified`; a date validator
  therefore behaves as a mismatch and gets the full file.
- **`inline` by default, `?download=1` for `attachment`.** The display name is the original
  file name, safely quoted and repeated RFC 5987-encoded in `filename*`; it never becomes a
  path.
- The body is a `createReadStream`, never a buffered `readFile`; a range opens only that
  window. A missing file on disk answers `404`, not a broken stream.
- The global `onSend` hook now sets `cache-control: no-store` **only when the route did not
  set a policy**, so the cover route's `private, max-age` is no longer overwritten.

**Consequences.**

- Downloads, resumed transfers and a future pdf.js range loader share one endpoint.
- The reader still fetches the whole file (ADR-0014); supporting ranges on the server did
  not change the engine's `fetchFile` behaviour. That remains the next measurable step.
- Content-type comes from the stored format, not the client's declared MIME.
- Serving the file is one indexed read plus a stream; it does not add a second storage layer.
