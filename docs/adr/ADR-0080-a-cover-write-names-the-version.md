# ADR-0080 — A cover write names the version it was decided against

**Status** Accepted · 2026-12-13 · amends ADR-0044

**Context.** A jacket has one slot and two writers. The owner's own image goes in through
`PUT /api/books/:id/cover` from `EditBookDialog`; a PDF's page one goes in through the *same* route
from the background paint `LibraryScreen` starts when an import carries no cover (ADR-0045).
Rendering that page over byte ranges (ADR-0033) takes seconds to tens of seconds on a slow link,
and both writes were unconditional last-writer-wins: `setOwnerCover` overwrote `custom_cover_path`
and returned the path it displaced so the route could unlink it (ADR-0075's rule, correctly
applied to a write that had no business happening).

So the sequence was ordinary, not exotic. The owner imports a large PDF; the paint starts; the owner
opens the new book, does not like the generated jacket they see, and uploads a JPEG of their own —
the dialog reports success. The paint finishes, PUTs, and the image the owner chose is gone from the
row *and* from the disk, replaced by page one, with the version bumped so every client dutifully
re-fetches the picture nobody asked for. The request that won was the one the owner never made, and
nothing anywhere reported it. The same hole was open to any second client: a stale upload always
won, and always deleted the file it displaced.

The wire already had the version — `coverVersion`, in every summary, in the cover URL and in the
`ETag` (ADR-0044) — so the client could always say which jacket its write was decided against. It
just was not asked.

**Decision.**

- **The write carries a precondition.** `PUT /api/books/:id/cover?coverVersion=N` says "the jacket I
  am replacing is version N". `setOwnerCover` reads the row and compares inside the same transaction
  as the update, so two writers cannot slip between the read and the write. A version that does not
  match is refused with `409 cover_conflict`: the row keeps its version and its picture, no file that
  row names is unlinked, and the bytes this request wrote are discarded (next bullet).
- **The field is optional, and that is the compatibility story.** No `coverVersion` is the
  unconditional write the route has always answered, which is what a client that predates the field
  — an older shell, the phone — sends. `shared/books.ts` types it as optional for that reason, not
  as an oversight.
- **A refused write takes only the bytes no row names.** The bytes are written before the row is
  touched (the row must never point at a file that does not exist yet), so a refusal has to discard
  what it wrote. The path is the image digest, which means the losers' bytes are very often the
  winner's: the same picture uploaded twice names one path. On a refusal the route asks `getCover`
  before discarding, and leaves the file alone when the row still names it — ADR-0075's rule, applied
  to the new refusal.
- **The background paint is the writer that defers.** `attachPdfCover` sends the version the import
  answered with and drops a `409` silently, the way it already dropped every failure but a `401`
  (which signs the owner out): the slot was filled by a decision the owner made, and page one has
  nothing to add to it.
- **The owner's explicit choice still wins, once.** `EditBookDialog` sends the version it is drawing
  and, on a `409`, re-reads the book and applies the image against the version that won. The race
  here is symmetric — a dialog open across a finished paint would otherwise refuse the picture the
  owner just picked — but only the owner's explicit write retries, and only once; the paint never
  does.

**Consequences.**

- An image the owner chose can no longer be erased, from the row and from the volume, by a write
  that was already in flight when they made it. The PDF whose slot was filled is left alone: the
  paint is refused and the picture that shows is the owner's image. Page one shows only when nobody
  filled the slot, which is the case the paint exists for.
- A second client (another machine, a reloaded tab) can no longer displace a jacket by arriving
  last: the edit dialog is told the version moved, re-reads the book and re-applies the picture it
  was already showing once, against the version that won. The owner is not asked in between — the
  dialog is an explicit choice and its picture is the one they picked — so the outcome is the same
  image, written against the current row instead of over an unseen one. The unconditional path
  still exists for clients that do not send the field, so the guarantee is opt-in per request —
  the honest shape, since an old client cannot be taught to read first.
- `server/cover.test.ts` pins the four: a stale write is refused and moves neither row nor file
  (leaving no new blob in `covers/`), a refused write does not unlink a path the winning row names,
  a current-version write replaces the image and removes the file it displaced, and a write with no
  version is still applied. `e2e/app.spec.ts` pins the two client writes in the browser: the paint a
  new PDF starts arrives with `?coverVersion=0`, and so does the dialog's upload of the jacket it is
  drawing (the version it drew, which is `0` in that test) — reverting either to the unconditional
  write fails the smoke suite instead of passing it.
- **What is not fixed.** `DELETE /api/books/:id/cover` has no precondition either, so a removal
  decided against an older jacket still removes the picture a write has since put there: the removal
  wins, the book falls back to the file's cover (the generated jacket, for a PDF), and nothing
  reports it. The field would be the same one, and no client sends it today. The background paint is
  not what undoes a removal: a removal moves the version, so a paint that was already rendering is
  refused like any other stale write, and page one returns only through a write that names the
  version in force — the owner's *Use page 1*, or the paint a later import of the file starts. A
  write with no version remains last-writer-wins by construction.
