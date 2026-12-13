# ADR-0033 — A PDF is read by ranges; an EPUB stays a download

**Status** Accepted · 2026-12-03 · supersedes ADR-0014, amends the file source in ADR-0021

**Context.** ADR-0014 shipped full-file downloads and deferred the range loader for PDF until there
was a network to measure. Every open of an 89 MB PDF therefore paid 89 MB before the first page,
even though ADR-0020 had already taught the route `206`/`416` with a content-hash `ETag`. The
server side had no consumer.

pdf.js already reads by ranges: foliate's `makePDF` builds a `PDFDataRangeTransport` and answers
each request with `file.slice(begin, end).arrayBuffer()`. What is missing is a source that asks
the server for those slices, because `view.open` only fetches a URL whole. An EPUB cannot use
ranges well: a zip's central directory is at the end, so every entry lookup would be another round
trip for a file that is usually small.

**Decision.**

- **`app/lib/reader/range.ts` is a file-shaped source, not a patched engine.** It exposes `size`,
  `slice().arrayBuffer()`, and the `arrayBuffer()` that `view.open` duck-types on to tell a source
  from a finished book. foliate's own `makePDF` does the rest, so the vendored tree stays untouched
  and `makePDF` is not copied into `app/`.
- **64 KiB blocks, the same `rangeChunkSize` pdf.js asks in.** The engine's format probes (`isZip`
  reads four bytes, `isPDF` five) and the first page share one request, and blocks are memoised: a
  page's several reads do not become several round trips.
- **The first block is fetched before the engine sees the file.** Its `Content-Range` is the only
  authoritative size — the catalogue's is a hint taken at import — it answers the probes for free,
  and a failure there still has the saved copy to fall back to. Once pdf.js is mid-open there is no
  clean way back.
- **Only a PDF over the network takes this path.** EPUB and AZW3 stay whole downloads; a PDF opened
  offline is read from IndexedDB as a `File`, exactly as a saved copy always was.
- **The opening phase is indeterminate.** A range load has no completion fraction to show: page 1
  of the fixture needs 132 KB of 4 MB and pdf.js will never ask for the rest. The full-file progress
  bar stays on the download path; the range path shows the size and a spinner instead of a
  percentage that would sit at 3%.
- **Every range request carries the reader's `AbortSignal`.** foliate's transport never aborts on
  its own, so closing a slow open is the only thing that stops pdf.js asking for more.
- **A `200` is not an error.** A proxy that strips `Range` sends the whole file; it is kept and
  every later slice is answered from memory instead of retrying the range.

**Consequences.**

- Measured by `e2e/app.spec.ts` against a 4,198,217-byte PDF whose objects sit behind a 4 MiB
  comment: page 1 paints after **three range requests and 134,985 bytes — 3.2% of the file**. Every
  answer is `206` with a `Content-Range` total, and turning to page 2 adds slices without fetching
  the rest.
- The block cache holds only what pdf.js asked for. Reading every page of an 89 MB book still ends
  with every block in memory, which is the old behaviour's floor, not a regression; a reader who
  goes back to an early page gets it from the same map.
- Range answers are `no-store` like every other file response, so a re-open fetches its windows
  again. The offline answer stays "save the book", not "the browser cached it".
- A PDF opened offline, or after a failed range probe, goes through the saved copy; when there is
  none, the reader explains instead of hanging.
- EPUB and AZW3 are unchanged and still report byte progress, because their download really is
  one.
- `view.open`'s `arrayBuffer` check is a vendored contract nobody wrote down: a source without it
  is treated as a finished book and `open` throws on `sections`. The range source carries the
  method, and `AGENTS.md` records it for the next source-shaped object.
