# AGENTS.md

Guidance for coding agents working in this repository. Read this first, then follow the
pointers — do not duplicate what lives in `docs/`, and do not trust this file over the code.

## What this repository is

Two things share this repo, and confusing them is the most common mistake:

1. **A component sheet** (`src/`) — a virtual library UI (EPUB/PDF) built as ~47 isolated
   specimens across 8 sections. This is real, working, and the source of truth for the visual
   system. It is **not** the application: there is no router, no API, no persistence beyond
   `localStorage` for demo state.
2. **The planned application** — a single-user personal library (EPUB, PDF, AZW3) that runs on
   a cheap VPS (2 GB RAM, 1 core). Books, progress and annotations live server-side and sync
   across devices. Not built yet; see `docs/ARCHITECTURE.md`.

Upload and in-app reading are **simulated on purpose** in the sheet (timer-driven progress,
hard-coded pages). Do not wire `pdf.js`, `epub.js` or a real parser into `src/` — the reading
engine decision is recorded in `docs/DECISIONS.md` (ADR-0007), validated with a throwaway prototype
that is no longer in the repository (ADR-0015).

## Commands

```bash
npm install
npm run dev            # http://localhost:5173
npm run build          # check:tokens && tsc --noEmit && vite build
npm run check:tokens   # token guard; also runs as part of build
```

`npm run build` fails on purpose if hand-written type, motion, layer or colour values creep back
into components. Never bypass the guard by relaxing the script — add a token instead.

## Hard invariants

Violating any of these is a review reject, not a style preference.

- **No default Tailwind ramp.** `text-xs`, `text-sm`, `text-base`… do not exist. Use the semantic
  scale: `text-eyebrow` (the most used), `text-caption`, `text-meta`, `text-body`, `text-title-sm`,
  `text-lead`, `text-title`, `text-subtitle`, `text-headline`, `text-display`, `text-hero`.
- **12 px is the floor.** Nothing in the interface renders smaller.
- **No arbitrary values.** No `text-[13px]`, `tracking-[0.18em]`, `z-[60]`, `shadow-[…]`, inline
  hex. `npm run check:tokens` enforces this.
- **Colours come from CSS variables** declared in `src/index.css` (`:root` / `.dark`). `dark:` is
  reserved for tints of small surfaces (badges, search field, active navigation).
- **`src/lib/palette.json` is the only source of the five brand colours.** It is imported by
  `tailwind.config.js`, `App.tsx`, `Wordmark` and `lib/books.ts`. Never retype a hex.
- **Covers and spines keep their colour in both themes.** They are objects, not surfaces.
- **Every overlay renders in a portal**, `z-overlay` for modals, `z-popover` for anchored panes,
  and uses `useFocusTrap` (Escape, focus restore, `[data-autofocus]`).
- **No external images, no gradients.** Covers are generated from the palette.

## Where things live

| Path | What it holds |
| --- | --- |
| `src/components/` | the components (several files export two, e.g. `Button` + `IconButton`) |
| `src/catalog/Specimen.tsx` | `Specimen`, `Section`, `SpecimenGrid` — the frame |
| `src/catalog/Specimens.tsx` | stateful demos for the book-domain components |
| `src/catalog/GenericSpecimens.tsx` | demos for Primitives, Inputs, Overlays |
| `src/App.tsx` | the sheet: `sections` array drives the index and the render tree |
| `src/lib/` | `theme.tsx`, `books.ts`, `palette.json`, `cn`, `useControllableState`, `useFocusTrap`, `usePersistentState` |
| `src/index.css` | theme variables, container-query helpers, disclosure grid, native range track |
| `tailwind.config.js` | the entire type scale, tracking, leading, durations, z-index, shadows |
| `scripts/check-tokens.mjs` | the token guard |

## Adding a component

A component is not done until all five steps are in:

1. `src/components/<Name>.tsx`
2. a specimen in `src/catalog/GenericSpecimens.tsx` or `src/catalog/Specimens.tsx`
3. an entry in the `sections` array in `src/App.tsx` (`[id, Name]` — the id is the anchor)
4. the `<Specimen>` in the matching section of `App.tsx`
5. a row in the component table in `README.md`, plus its main props

## Reader integration facts (measured, not assumed)

- Engine: `foliate-js`, MIT, plain ES modules, no types, no releases or tags — pin by commit SHA
  (`78914aef` when it was validated). Not vendored right now: see ADR-0015.
- **When it comes back it needs two patches** to its `pdf.js` (static asset base, trailing slash),
  otherwise Vite fails with a 500, then a MIME error, then a worker 404. Exact code in ADR-0015.
- **Positions and annotations are keyed by book id, never by format or list index.** A CFI is
  only meaningful inside its own book; reusing one across books throws
  `setEnd: parameter 1 is not of type 'Node'`.
- **EPUB and PDF share one reader surface.** `folio-view` (paginator) renders both; PDF content
  is a canvas plus a text layer, so typography overrides do not apply to PDF — only zoom.
- **A cover page is a valid page.** Real EPUBs open on an image with zero text; never use
  "has text" as the success signal.
- Opening a book is a **full download** today (`fetchFile`), with no `Range` requests.

## Scope boundaries

Do not, unless explicitly asked:

- add a real EPUB/PDF parser to `src/` (the sheet stays simulated)
- change the type scale, palette or shadow set without adding a token and updating the README tables
- introduce a state library, a router or a CSS-in-JS runtime (state is local, `cn()` joins classes)
- add `dark:` variants outside the small-surface tints
- attach reader listeners after `await view.open()` — you miss the first section's events
- vendor the reading engine before the app that consumes it exists (ADR-0015)

## Definition of done

`npm run build` green (which means `check:tokens` and `tsc --noEmit` are green), the component
appears as a specimen with its states, light and dark both correct, keyboard reachable, the
README table updated, and no new arbitrary values.

## Doc map

| File | Audience | Holds |
| --- | --- | --- |
| `README.md` | humans | getting started, tokens, typography, palette, component table |
| `docs/ARCHITECTURE.md` | both | product, constraints, planned stack, data flow, measured facts |
| `docs/DECISIONS.md` | both | append-only ADRs: why, with evidence |
| `docs/CONVENTIONS.md` | both | the component contract, accessibility, registry checklist |

One fact, one file. If something here drifts from the code, fix the file — do not add a second
copy elsewhere.
