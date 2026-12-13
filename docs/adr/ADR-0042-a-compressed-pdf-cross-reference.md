# ADR-0042 — A compressed PDF cross-reference is decoded with `node:zlib`, not with a parser

**Status** Accepted · 2026-12-08 · narrows the consequence recorded in ADR-0018, closes the
backlog's *PDF metadata inside object streams* item

**Context.** ADR-0018 read `/Info` by scanning the file text: the last `/Info N G R` in the
trailer, then a literal `N G obj` block. A PDF 1.5 file keeps neither. Its cross-reference is a
stream (`/Type /XRef`), its document info lives inside a Flate-compressed object stream
(`/Type /ObjStm`), and the only `/Info` reference sits in the xref stream's dictionary, pointing at
an object number that has no literal header anywhere. The importer found the reference, failed to
find the object, and fell back to the file name with `needsReview` — safe, honest, and wrong about
a file whose real title was right there. ADR-0018 called "a real PDF parser" the upgrade path;
what the gap actually needed was two decompressions, not a dependency.

**Decision.**

- **Locate the section where `startxref` says**, then follow `/Prev` for at most eight older
  sections, newest rows first. A section that is a classic table contributes only its trailer's
  `/Prev`: its rows point at literal objects the text scan already read, and the existing path
  stays in charge of those files.
- **Decode the rows from `/W` and `/Index`, honouring `/DecodeParms`.** Every row is
  `type, field2, field3`; type 1 is a byte offset, type 2 is an object-stream number plus index,
  type 0 is free. The PNG predictor (`/Predictor 12 /Columns N`) is not optional: pdf.js and most
  writers emit it, and skipping the per-row unfiltering shifts every offset by a byte per row.
- **Inflate the object stream and read one object.** `/N` and `/First` come from the stream's own
  dictionary; the first `/First` bytes are `N` pairs of "object number, offset", and only the pair
  whose number is the one asked for is cut out and handed to the existing `fieldInBlock` reader.
  The depalletising of an entire PDF is not attempted.
- **`node:zlib` only.** `inflateSync` with `maxOutputLength` caps a stream at 8 MB: on a 2 GB VPS a
  decompression bomb is a memory limit, not a parse failure. Any filter other than a lone
  `FlateDecode`, any broken offset, any missing key returns `null`; the fallback path is untouched,
  so a file that yields nothing still imports with its name and `needsReview`.
- **`/Info` before XMP, in both cases.** The xref path slots in *after* the literal scan and
  *before* the XMP fallback. XMP is often what the producing tool wrote at creation while the Info
  dict is what a person edited afterwards, so letting XMP win only for compressed files would make
  the reported title depend on which cross-reference a file happens to use. One precedence rule,
  compressed or not; poppler's `pdfinfo` reads the same way.
- **Only when the whole file was read.** The compressed path needs byte offsets, and the two-window
  read used above 6 MB has none. A large file on this path keeps today's answer rather than a
  wrong one.

**Rejected.**

- **XMP first, then `/Info`.** Cheaper, and it changes which title every already-working file
  reports. It also does nothing for the file in the bug report, which carries no XMP at all.
- **`pdf.js` on the server.** It is vendored for the client (ADR-0021), it expects to run in a
  worker with a canvas-sized memory budget, and shipping it into the import path for two strings
  is a different failure surface on the smallest machine in the system.
- **Scanning every `/Type /ObjStm` for a `/Title`.** It works on the fixture and lies on real
  files: the object streams hold outline items too, and picking the first `/Title` found is how
  ADR-0018's `candidateInfoBlocks` was born. The cross-reference names the one object that is the
  document info; follow it.
- **A general object resolver.** Reading indirect `/Length`, the full `/Prev` object graph and
  cross-reference tables proper is a parser by another name. The narrower read answers the gap,
  and the fallback already covers what it does not answer.

**Consequences.**

- A compressed-xref PDF reports the title and author it actually carries. `server/books.test.ts`
  imports such a fixture twice — once plain, once with an XMP packet that disagrees — and asserts
  the Info values and `needsReview === false`; the uncompressed fixture's assertions are unchanged
  and still pass, which is what pins the precedence rule in both directions.
- The fixture (`buildCompressedPdf` in `server/test/fixtures.ts`) is real bytes: xref stream,
  `/W [1 2 1]`, `/Index`, PNG Up predictor, `/Type /ObjStm` with `/N` and `/First` packing three
  objects — a decoy outline entry with its own `/Title`, the Info dict second, and a third entry —
  because a one-object stream cannot tell a number lookup from "take the only object". Poppler's
  `pdfinfo` reads its title out of that stream, so the suite is not testing the reader against its
  own idea of the format.
- The gap narrows rather than closes: an encrypted PDF, an unusual filter chain, and a file over
  the 6 MB whole-file window still fall back to the file name (recorded in `ARCHITECTURE.md`,
  gap 4). A future fix for large files would have to read the xref stream by range, which is the
  same shape as the client's PDF range loader (ADR-0033) and not this branch. That refusal is now
  a test, not a comment: a third case pads the same fixture past the window with a PDF comment and
  asserts the file name and `needsReview: true`.
- `docs/BACKLOG.md` was renumbered on this branch: closing this item moved *Two devices offline on
  the same book* from 4 to 3, so ADR-0037's "backlog item 4" now points at nothing. That file is
  append-only, so the stale number stays where it was written; read it as *Two devices offline*.
