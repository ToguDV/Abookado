# API

The HTTP surface of `server/`: routes, headers, status codes and the rules behind them. Nothing
else — how the reader uses them is [`README.md`](../README.md), why they are shaped this way is
[`DECISIONS.md`](./DECISIONS.md), and the tables they read and write are in
[`ARCHITECTURE.md`](./ARCHITECTURE.md).

## Authentication

`server/` boots with `npm run start`, the client with `npm run dev` (Vite proxies `/api`).
One owner row, one credential, sessions in SQLite. No registration endpoint exists.

| Route | Cookie | Answers |
| --- | --- | --- |
| `POST /api/auth/login` | sets `library_session` | `200` + user, `401` generic, `429` with `Retry-After` |
| `POST /api/auth/logout` | clears it | `204`, deletes the row |
| `GET /api/auth/me` | cookie or bearer | `200` + user, `401` |
| `POST /api/auth/device` | username/password (throttled like login) | `201` + `{ token, device }` once; only the hash is stored |
| `GET /api/auth/devices` | cookie or bearer | the owner's live devices (no hashes) |
| `DELETE /api/auth/devices/:id` | cookie or bearer | `204`; revokes that device (idempotent) |
| `GET /api/health` | — | `{ ok: true }` |

- **Password:** scrypt (`N=2^15, r=8, p=1`, 32-byte key, 16-byte salt) in the format
  `scrypt$N$r$p$salt$key`. Created and rotated by `npm run auth:create`, never by the client.
- **Sessions:** the cookie carries 32 random bytes; the database stores only the SHA-256. The TTL
  is seven days from the **last renewal**, and a session slides at most once a day
  (`SESSION_RENEW_HOURS`), so an ordinary protected request is still one indexed read and no write;
  the renewal re-sends the cookie with the new `max-age`. An idle session still expires. Rotating
  the password deletes every session (ADR-0017, narrowed by ADR-0041).
- **Cookie:** `HttpOnly`, `SameSite=Lax`, `Secure` when `COOKIE_SECURE`/production, `Path=/`.
- **Login throttle:** 10 failures per IP per 15 minutes, `429` afterwards, counted in the
  `login_failure` table so ten failures survive a restart; expired rows are swept on the next
  attempt and the table is capped, so a distributed burst cannot grow it without bound. A spent
  budget still admits one attempt every ninety seconds (the window over the limit), so a shared
  address cannot lock the owner out of their own library while an attacker buys nothing (ADR-0048).
- **CSRF:** no token. `SameSite=Lax` withholds the cookie from a cross-site POST, which is the
  whole control: the two multipart routes (upload, cover) do take the one body a cross-site form
  sends with no preflight, and they arrive without the cookie (ADR-0092).
- **One owner by construction:** `user.id` is `check (id = 1)`; there is no `owner_id` anywhere.
- **Device tokens (Android):** `POST /api/auth/device` verifies the same credential and mints a
  `ldt_` token (32 random bytes, base64url); the database keeps only its SHA-256, as with the
  cookie (ADR-0065). The guard reads `Authorization: Bearer` **first and alone** — an invalid
  bearer is a `401`, never a fall-through to a cookie beside it — and only a request with no
  `Authorization` header reaches the cookie. A token's expiry is **fixed** at mint
  (`DEVICE_TOKEN_DAYS`, 90 by default; it does not slide), revocation is a `revoked_at` stamp
  listed nowhere, and rotating the password (`upsertOwner`) revokes every device token with
  every session. `last_used_at` moves at most once an hour, so a lookup stays a read.

Either credential opens every guarded route; the cookie is what the browser keeps, so `curl` keeps
it in a file.

```bash
curl -c cookies.txt -H 'content-type: application/json' \
  -d '{"username":"owner","password":"<the credential>"}' \
  http://localhost:8787/api/auth/login
# 200 {"user":{"username":"owner"},"expiresAt":1798…} and a `library_session`
# cookie, `HttpOnly; SameSite=Lax; Path=/`, written to cookies.txt
# 401 {"error":"invalid_credentials"} · 429 + `Retry-After` while the throttle is spent

# a device token is the phone's credential: no session, no cookie, minted once
curl -H 'content-type: application/json' \
  -d '{"username":"owner","password":"<the credential>","label":"phone"}' \
  http://localhost:8787/api/auth/device
# 201 {"token":"ldt_…","device":{"id":"…","label":"phone","createdAt":…,"expiresAt":…}}
curl -H 'Authorization: Bearer ldt_…' http://localhost:8787/api/books
```

## Catalogue

Upload, import, browse, edit and delete — all behind the session.

| Route | Does |
| --- | --- |
| `POST /api/books` | multipart `file`: stream, hash, detect, import, dedup |
| `GET /api/books` | one page of summaries, newest first: `q`, `format`, `genre`, `needsReview`, `sort`, keyset `cursor`, `limit` (60 by default, at most 200); answers `nextCursor`, `total`, `totalBytes` and the genre facet — for `sort=reading`, the rail's own length, its own bytes and an empty facet (ADR-0039) |
| `GET /api/books/:id` | detail, including `originalName` and `language` |
| `PATCH /api/books/:id` | `title`, `authors[]`, `subjects[]`, `genres[]`; replaces lists |
| `DELETE /api/books/:id` | row, bytes and both covers, then prunes shared rows |
| `GET /api/books/:id/file` | the book bytes: session-guarded stream, `ETag`, single ranges |
| `PUT /api/books/:id/cover` | multipart `cover`: the owner's image, sniffed, replacing the previous one; `?coverVersion=` is the precondition, `409 cover_conflict` when it moved (ADR-0044, ADR-0080) |
| `DELETE /api/books/:id/cover` | drops the owner's image; the file's own cover comes back |
| `GET /api/books/:id/cover` | the jacket in force (owner's image, else the file's) with a versioned `ETag`, `private` cache; `?w=` one of `COVER_WIDTHS` renders it at that width (ADR-0053) |
| `GET /api/books/:id/progress` | the saved position or `null`, carrying the client capture as `capturedAt` when the write had one (ADR-0072), the chapter's resource as `href` when the row names one (ADR-0087), and the place inside that chapter as `chapterFraction` when the writer measured one (ADR-0089) |
| `PUT /api/books/:id/progress` | upsert `cfi`, `dialect` (default `'cfi'`), `fraction`, `section`, `href` (the chapter's resource) and `chapterFraction` (the place inside it), the last two cleared by a winning write that omits them; forward-only on `captured_at`; answers the stored row and `applied` |
| `GET /api/books/:id/annotations` | one page of this book's bookmarks, highlights and notes, newest first: keyset `cursor`, `limit` (200 by default, at most 500); answers `nextCursor` (ADR-0047) |
| `POST /api/books/:id/annotations` | create one annotation, idempotent on the client's id (`201`, `200` on a replay, `409` on a tombstone) |
| `PATCH /api/books/:id/annotations/:annotationId` | edit note or colour; forward-only on `captured_at` and on the row version the draft was read from (`baseUpdatedAt`); answers the stored row and `applied` (ADR-0078) |
| `DELETE /api/books/:id/annotations/:annotationId` | remove one annotation |

```bash
# with a session cookie in cookies.txt
curl -b cookies.txt -F file=@book.epub http://localhost:8787/api/books
curl -b cookies.txt http://localhost:8787/api/books                    # first page of 60
curl -b cookies.txt 'http://localhost:8787/api/books?q=sebald&format=epub'
curl -b cookies.txt 'http://localhost:8787/api/books?cursor=<nextCursor>'   # the next page
curl -b cookies.txt http://localhost:8787/api/books/1/file -o book.epub
curl -b cookies.txt -H 'Range: bytes=0-1023' http://localhost:8787/api/books/1/file
curl -b cookies.txt -X PATCH -H 'content-type: application/json' \
  -d '{"title":"Fixed","authors":["A. Author"],"subjects":["Essays"]}' \
  http://localhost:8787/api/books/1
```

`GET /api/books` is a page, not the library: `q` (folded, substring, over title, authors, subjects
and genres), `format`, `genre`, `needsReview`, `sort` (`added` or `reading`), an opaque keyset
`cursor` and `limit` (60 by default, at most 200: more is a `400`). The response carries
`nextCursor`, `total`, `totalBytes` and the genres the library holds, so the shelf can say how big
the library is without downloading it — except `sort=reading`, whose plank answers its own length
and an empty facet rather than pay for the library-wide count and distinct (ADR-0039).

### Uploads, covers and files

Uploads stream to `data/tmp/`, are hashed and stored as `data/books/<xx>/<sha256>.<ext>`; the
client file name never becomes a path. EPUB covers are extracted to `data/covers/`; a PDF has no cover object, so page one is painted by the
vendored pdf.js in the browser and kept as the owner's image (ADR-0045); an AZW3 stays generated
from the palette until the owner puts an image on the book. `PUT /api/books/:id/cover` takes that
image (JPEG, PNG, WebP or GIF, sniffed by magic bytes, at most `MAX_COVER_MB`), keeps it beside
the file's own cover, and `DELETE` drops it again (ADR-0044).
`GET /api/books/:id/cover?w=<128|192|320|448>` answers the jacket rendered at that width, so the
shelf, the drawer and the edit form each get the size they paint instead of downscaling 1200 px
nine times over (ADR-0053); with no `w` the stored file is served untouched.
`GET /api/books/:id/file` streams the bytes behind the session, with the SHA-256 as `ETag`,
`If-None-Match` support, one `Range` at a time and `?download=1` for an attachment. The reader is
the range client: a PDF asks for windows, an EPUB downloads the file.

### Storage

All under `DATA_DIR`:

```
data/books/<xx>/<sha256>.<ext>            never the client file name
data/covers/<sha256>.<ext>                the cover the file carried (EPUB only), capped
                                          at 1200 px on the way in (ADR-0052)
data/covers/<sha256>-<image>.<ext>         the owner's own image, beside it (ADR-0044),
                                          or page one of a PDF, painted in the client (ADR-0045)
data/tmp/                                 upload staging, same filesystem as books/
```

A rendition (`?w=`, ADR-0053) adds no file: it is the stored cover through Lanczos at the width a
box paints, memoised in memory and never written, so the data directory is exactly the library.

The table is the authority, and `npm run gc` is how that is checked: it lists every file under
`books/` and `covers/` that no row names — an unlink a read-only volume refused, a crash between a
delete's commit and its unlink — and `--delete` removes the ones old enough not to be an import
still landing (ADR-0075). An unlink that fails for any reason other than `ENOENT` is logged, never
counted as a clean delete.

### Rules that are not optional

- **Format from bytes**, never extension or declared MIME.
- **A file that imports nothing still imports.** Title falls back to the file name,
  `needsReview` turns on; the file is never rejected for bad metadata.
- **Dedup by SHA-256**; a re-upload answers the existing book with `duplicate: true`.
- **Authors are ordered many-to-many**; `person` is canonical with a `sort_name`.
- **Delete is hard** and prunes unreferenced `person` / `tag` rows.
- **Limits are configuration**: `MAX_UPLOAD_MB` (200), enforced while streaming; a cover has its
  own, `MAX_COVER_MB` (8), applied per request (ADR-0044).
- **A cover is stored at the size it is drawn at, and served at the width it is painted.** Both
  write paths (the import's extracted jacket and the owner's image) pass through
  `server/import/cover.ts`: an image whose longest edge exceeds 1200 px is scaled down, flattened
  onto paper and re-encoded JPEG q88/4:4:4 with an unsharp mask; anything inside the cap is kept byte
  for byte, and a 2100×2756 PNG handed to a browser without a usable GPU would be point-sampled into
  speckle rather than filtered (ADR-0052). Reading is the other half: the shelf packs jackets
  176–212 px tall — 117–141 CSS px wide — the drawer draws 128 and the edit form 80, so the cover
  route renders the stored file at one of `COVER_WIDTHS` (128/192/320/448), the client turns that
  ladder into `srcSet` and its box into `sizes`, and no compositor is ever asked to reduce a jacket
  more than 1.4× (ADR-0053).
- **Downloads are private and revalidatable**: one range at a time (`206` / `416`), never a public
  mount of `data/books/`, and the PDF reader is the range client (ADR-0020, ADR-0033).

### Metadata

| Format | Metadata source | Cover |
| --- | --- | --- |
| EPUB | `container.xml` → OPF `dc:title`, `dc:creator`, `dc:subject`, `dc:language` | manifest `cover-image`, `<meta name="cover">`, `cover.*`, base name |
| PDF | `/Info` object (literal, or inside a compressed object stream behind an xref stream), XMP fallback | page one, rendered in the client and kept as the owner's image (ADR-0045); the drawn jacket until it lands |
| AZW3 | MOBI full name, EXTH 100 / 105 / 503 / 524 | none — generated on the client, or the owner's image (ADR-0044) |

Automation cannot classify reliably. EPUB carries `dc:creator` and `dc:subject`, but `subject` is
free text and often empty; PDF carries `/Title` and `/Author` only when the producer filled them,
and virtually never a genre.

So: **import what the file claims, mark the rest as unclassified, and let the owner correct it.**
Author is canonicalised with the variants kept; tags accumulate instead of competing. This puts an
edit surface in the app, which is why the component sheet needs input primitives, not just covers.

Genres are the exception to "import what the file claims": a small rule table
(`server/import/genres.ts`) derives them from the subjects at import, inside the closed set in
`shared/books.ts`, deduplicated, in that set's order and capped at five. File text never writes
one; the owner does, in the edit dialog (ADR-0038). Subjects stay the imported, free-text kind and
are never collapsed into genres.

## Reading memory

Reading memory is book-scoped and ordered by the client's capture time: a PUT may carry `updatedAt`
(the moment the position was captured) and the server refuses one that is older than the stored row.
A position or annotation may also carry `dialect` (`cfi`, the default, or `locator`); the string
stays in the `cfi` field either way and the server treats it as opaque (ADR-0066). A position may
carry `href` besides: the resource of the chapter it sits in, in the writer's own form, stored as an
opaque string and cleared by a winning write that omits it (ADR-0087).

```bash
curl -b cookies.txt http://localhost:8787/api/books/1/progress
curl -b cookies.txt -X PUT -H 'content-type: application/json' \
  -d '{"cfi":"epubcfi(/6/10!/4/2,/3:0,/3:90)","fraction":0.24,"section":4}' \
  http://localhost:8787/api/books/1/progress

curl -b cookies.txt http://localhost:8787/api/books/1/annotations
curl -b cookies.txt -X POST -H 'content-type: application/json' \
  -d '{"id":"6f1c2a44-5f0e-4b1a-9c2d-7a3f8e0b6d15","kind":"highlight","cfi":"epubcfi(/6/10!/4/2,/3:0,/3:60)","excerpt":"…","color":"moss"}' \
  http://localhost:8787/api/books/1/annotations
# 201 {"annotation":{…}} · 200 with the stored row when that id is already there
# 404 {"error":"not_found"} when the book does not exist
# 409 {"error":"deleted"} when the id is a tombstone newer than this create (ADR-0040)
# 400 {"error":"invalid_request"} for an empty `cfi` or an id that is not lowercase hex in
# the UUID shape, any version (ADR-0037)
```

The `id` is the client's (ADR-0037), which is what makes the create idempotent: a queued highlight
replayed after a reconnect lands on the row it already made. An absent `id` is not a rejection —
the repository mints one with `randomUUID()` for an older shell — but then a second send makes a
second row.
