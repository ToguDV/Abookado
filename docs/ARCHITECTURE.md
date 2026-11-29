# Architecture

One page. If this file grows past two, it is documenting things that belong in code or in
`DECISIONS.md`.

## Product

A personal virtual library. One user (the owner) signs in, browses a catalogue organised by
metadata, uploads new books, and reads them in the browser or the installed PWA. Progress,
annotations and the books themselves live on the server and stay in sync across devices.

Formats in the actual library: **EPUB** (5 of 10 files), **PDF** (4), **AZW3** (1).

## Constraints

These drive every decision below:

- VPS with **2 GB RAM and 1 core**. No background workers competing with the request path.
- Single user. No registration, no roles, no multi-tenancy.
- Books are large: the current library is 340 MB, with individual EPUBs at 65 MB and PDFs at 89 MB.
- The reading experience must feel like a reader, not a PDF viewer: typography, margins, themes,
  highlights, position memory.

## Shape

Today only the component sheet exists (`src/`). The target shape is a single repository with two
runtimes:

```
src/            component sheet — design system, simulated reading on purpose
app/            the application client — session gate today, catalogue next
server/         Node/TS + Fastify + SQLite, single process (auth shipped)
shared/         wire types both runtimes import
vendor/         (planned) the pinned reading engine, patched — see ADR-0015
```

The sheet is not the app. It is the visual contract the app will consume.

## Stack

| Layer | Choice | Why |
| --- | --- | --- |
| UI | React 19 + TypeScript 5.7 + Vite 6 + Tailwind 3 | already in place, token-guarded |
| Server | Node/TS + SQLite (`better-sqlite3`) | one language, types shared with the client, synchronous SQLite is fast on local disk |
| Reading engine | `foliate-js` (client-side) | see below |
| Auth | Fastify 5 + a session row in SQLite, `httpOnly` cookie | one user; a door, not an identity system (ADR-0011, ADR-0017) |
| PWA | installable shell, explicit per-book offline | see `DECISIONS.md` 0012 |

## The reader

**Client-side rendering.** The server only stores and serves bytes; the browser parses and
paginates. On a 1-core box this is the difference between a usable reader and a busy loop.

`foliate-js` was chosen, validated and then removed with the prototype (ADR-0015); it comes back
when the app is written. It handles EPUB, MOBI/AZW3, FB2, CBZ and PDF
(through pdf.js) with **one reader surface**, which is why it won: `BookPage`, `ReaderToolbar`,
`TableOfContents` and `AnnotationsPanel` map to both formats with a single position model. Readium
would have meant two readers and two models to reconcile.

Measured on this machine against the real library with headless Chromium, by a throwaway
prototype that has since been deleted. The numbers are a record of that validation, not something
the repository can currently reproduce:

| Book | Format | Size | Sections | TOC | Open |
| --- | --- | --- | --- | --- | --- |
| AZW3 | azw3 | 0.3 MB | 42 | 13 | 395 ms |
| Barbellion | epub | 0.5 MB | 28 | 9 | 374 ms |
| Smullyan | pdf | 6.9 MB | 254 | 7 | 580 ms |
| Kafka | epub | 10.2 MB | 16 | 8 | 419 ms |
| Eviston | epub | 15.7 MB | 78 | 15 | 393 ms |
| Kleppmann | epub | 20.6 MB | 25 | 18 | 426 ms |
| Pixel Logic | pdf | 48.5 MB | 242 | 15 | 744 ms |
| Xu vol. 2 | epub | 65.4 MB | 39 | 16 | 508 ms |
| Murphy grammar | pdf | 82.8 MB | 364 | 22 | 732 ms |
| Murphy essential | pdf | 89.1 MB | 294 | 23 | 876 ms |

### Layers of styling

Three independent surfaces, controlled three ways:

| What | How |
| --- | --- |
| Toolbar and controls | **Ours.** The engine ships no UI — its demo viewer is a demo, not a component library |
| Margins, columns, page size, flow | element attributes: `flow`, `gap`, `margin`, `max-inline-size`, `max-block-size`, `max-column-count` |
| EPUB font, colour, background | `renderer.setStyles([before, after])` — the after sheet wins with `!important` and survives chapter changes |
| PDF page | nothing. Canvas; only zoom, plus an optional invert for dark mode |

`setStyles` beats publisher CSS that uses `!important` (verified against a hostile fixture), but
the drop cap in that same fixture survived, which is the behaviour we want: override the reading
surface, not the publisher's details.

### Positions and annotations

- EPUB: **CFI** (`epubcfi(/6/10!/4/2,/3:0,/3:90)`), computed with `view.getCFI(index, range)`.
- PDF: page index plus a synthetic CFI. Highlights on PDF are **unverified** — the next gap.
- Progress is written from the `relocate` event, debounced, and keyed by book id.
- Annotations: `view.addAnnotation()` emits `draw-annotation`; we call `draw(Overlayer.highlight,
  { color })`. The engine re-adds annotations per section on `create-overlay`.

**A CFI is only valid inside its own book.** Keying positions by anything other than the book id
produces `setEnd: parameter 1 is not of type 'Node'` as soon as a second book opens.

### What the engine gives for free

`epubcfi.js` (serialise/compare), `overlayer.js` (highlight, underline, squiggly, strikethrough,
outline), `progress.js` (section and TOC progress), footnotes, TTS, search, OPDS. We use a small
subset; the rest is available when the app needs it.

## Authentication (shipped)

`server/` boots with `npm run start`, the client with `npm run dev` (Vite proxies `/api`).
One owner row, one credential, sessions in SQLite. No registration endpoint exists.

| Route | Cookie | Answers |
| --- | --- | --- |
| `POST /api/auth/login` | sets `library_session` | `200` + user, `401` generic, `429` with `Retry-After` |
| `POST /api/auth/logout` | clears it | `204`, deletes the row |
| `GET /api/auth/me` | requires it | `200` + user, `401` |
| `GET /api/health` | — | `{ ok: true }` |

- **Password:** scrypt (`N=2^15, r=8, p=1`, 32-byte key, 16-byte salt) in the format
  `scrypt$N$r$p$salt$key`. Created and rotated by `npm run auth:create`, never by the client.
- **Sessions:** the cookie carries 32 random bytes; the database stores only the SHA-256. Fixed
  seven-day TTL, no sliding renewal, so a protected request is one indexed read and no write.
  Rotating the password deletes every session.
- **Cookie:** `HttpOnly`, `SameSite=Lax`, `Secure` when `COOKIE_SECURE`/production, `Path=/`.
- **Login throttle:** in memory, 10 failures per IP per 15 minutes, `429` afterwards. It resets on
  restart, which relaxes the limit rather than locking anyone out.
- **CSRF:** no token. The cookie is `SameSite=Lax` and every mutating route only accepts
  `application/json`, which a cross-site form cannot send without a preflight we never allow.
- **One owner by construction:** `user.id` is `check (id = 1)`; there is no `owner_id` anywhere.

## Data model

Shipped: `user` and `session`. Planned: the rest.

```
user      id (always 1), username, password_hash, created_at, updated_at
session   token_hash (pk), user_id, created_at, expires_at, user_agent

book      id, title, author_id, format, path, size, added_at, cover_path, hash
person    id, name, sort_name            -- authors, one row per canonical name
book_tag  book_id, tag_id               -- accumulated, never competing
tag       id, name, kind (genre|subject)
progress  book_id, cfi, fraction, section, updated_at
annot      id, book_id, cfi, color, note, created_at
```

Rationale and rejected alternatives in `docs/DECISIONS.md`.

## Metadata

Automation cannot classify reliably. EPUB carries `dc:creator` and `dc:subject`, but `subject` is
free text and often empty; PDF carries `/Title` and `/Author` only when the producer filled them,
and virtually never a genre.

So: **import what the file claims, mark the rest as unclassified, and let the owner correct it.**
Author is canonicalised with the variants kept; tags accumulate instead of competing. This puts an
edit surface in the app, which is why the component sheet needs input primitives, not just covers.

## What is simulated today

| In the sheet | Reality |
| --- | --- |
| Upload progress | timer, no parsing |
| `BookPage` preview | text bars, fixed two pages |
| Library contents | `src/lib/books.ts`, 12 mock books |
| Persistence | `localStorage` via `usePersistentState` |

Do not "fix" these by wiring real parsers into `src/`. The real pipeline lives in the app.

## Known gaps

1. Highlights on PDF (page-level vs range-level) — unverified.
2. Production bundle of the engine: the two patches (ADR-0015) make it work under the Vite dev
   server; a `vite build` still needs `vendor/pdfjs/` reachable as static assets.
3. Offline: cache a book in IndexedDB, open from `Blob` (`view.open()` accepts `File`/`Blob`),
   and resolve progress conflicts (last write wins).
4. Opening a book is a full download; range requests were proven on the server side but the engine
   never asks for them.
5. Tests only exist for auth (`server/auth.test.ts`). The prototype had real browser checks
   (fixture, annotations, a 10-book sweep) and they died with it; they should come back as the
   app's smoke suite.
6. The login throttle is per process and in memory, and sessions do not slide: a device left open
   for more than seven days signs in again.
