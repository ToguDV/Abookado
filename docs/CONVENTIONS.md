# Conventions

The contract every component in `src/` must satisfy. It is extracted from what the repo already
does well; an addition that breaks it should be rejected in review. Token values, the type scale
and the palette live in `README.md` — this file does not repeat them.

## 1. The eleven rules

1. **Controlled by default.** Internal state only for ephemeral UI (open/closed, focus, hover).
   No `useState` for the value. Use `useControllableState`: pass `value` and it is controlled,
   omit it and it keeps its own state.
2. **Tokens only.** No `text-[…]`, `tracking-[…]`, `z-[…]`, `shadow-[…]`, no inline hex.
   `npm run check:tokens` must pass.
3. **Theme through variables.** Colours come from `src/index.css` (`:root` / `.dark`). `dark:` is
   only for tints of small surfaces. Covers and spines keep their colour in both themes.
4. **Typography ≥ 12 px** on the semantic scale (`text-eyebrow` … `text-display`, `text-hero`).
5. **Accessibility is not optional.** Visible focus, correct `aria-*`, `Esc` closes overlays,
   focus trapped through `useFocusTrap`, icon-only controls carry `label`/`aria-label`,
   `prefers-reduced-motion` respected (global in `index.css`).
6. **`className` and spread.** `className` merges onto the root container via `cn()`, `...rest`
   goes to the native element, `ref` is a prop (React 19 — no `forwardRef`).
7. **Overlays render in a portal.** `z-overlay` for modals and drawers, `z-popover` for anchored
   panes. Never a `z-` utility picked by hand.
8. **No external images.** Covers are generated from `src/lib/palette.json`.
9. **Full registration** when adding one: file in `components/`, specimen in
   `catalog/Specimens.tsx` or `catalog/GenericSpecimens.tsx`, entry in `catalog/sections.ts`
   (which `App.tsx` and `e2e/sheet.spec.ts` both read), the `<Specimen>` in that section, and a
   row in the README table with its main props.
10. **Animation is declarative.** Nothing animates from JS. A new animation is a keyframe plus a
    duration token in `tailwind.config.js`, and it respects `prefers-reduced-motion`.
11. **Reuse before you compose.** `app/` is assembled from `components/`, never rebuilt next to
    them. When a component lacks a prop, slot, variant or state, edit that component and its
    specimen — do not write a second one. A genuinely new component needs the user's agreement
    first (`AGENTS.md` → "When a component is missing something", ADR-0025).

## 2. Component API shape

Props follow the same order everywhere, which makes specimens readable and diffs predictable:

```
value / defaultValue / onChange     state
label / description / hint / error  copy
variant / tone / size               appearance
icon                               leading icon or icon-only
className / ...rest / ref           pass-through
children                           content
```

Naming rules:

- Boolean props are `adjective` without `is`/`has` (`disabled`, `open`, `wide`, `compact`).
- Callbacks are `on` + event (`onChange`, `onOpenChange`, `onSelect`), never `onValueChange`
  except where the base primitive already uses it (`Accordion`).
- `tone` is semantic weight (`neutral`, `accent`, `danger`), `variant` is the visual shape
  (`solid`, `ghost`, `outline`). Do not mix them.
- Union props are literal unions, not `string`.

## 3. Domain vs generic

Sections 01–05 (`Frame`, `Books`, `Upload`, `Reading`, `Feedback`) know the domain: they take a
`LibraryBook`, a format, a chapter list. Sections 06–08 (`Primitives`, `Inputs`, `Overlays`) must
have **no dependency on the book domain** — they are the generic kit the app uses everywhere.
Section 09 (`Access`) is the composed screen the app mounts first: `LoginScreen`. It takes
credentials through `onSubmit` and owns no request, no session and no fetch.

When a domain component starts needing a generic one, add the generic one to 06–08 and compose;
never import a book type into the generic kit.

## 4. Accessibility checklist

- Every control reachable with `Tab`, visible focus ring (never `outline: none` without a
  replacement).
- `aria-expanded` / `aria-controls` on disclosures; `aria-current` on the active nav or TOC item.
- Overlays: `role="dialog"` + `aria-modal`, labelled by their title, `Esc` closes, focus restores
  to the opener, optional initial focus via `[data-autofocus]`.
- Live regions for toasts and upload state.
- Selected state is a filled surface, never a faint colour difference alone.
- Contrast: 4.5:1 for body, 3:1 for large text and UI edges. The accent deepens in light mode for
  exactly this reason.

## 5. Editing existing components

Touching a component means checking three things, not one:

1. Does it still render in both themes? (the sheet is the test harness)
2. Does its specimen show the new state? If not, add it — a state without a specimen does not exist.
3. Does the README row still describe the real props?

A consumer in `app/` is a reason to extend a component, not a reason to copy it. Prefer adding
the prop the app needs (`cover`, `badge`, `empty`) over letting `app/` hold its own variant of
the same visual — rule 11.

If the change alters a documented invariant (a token, a palette value, a shadow), update the
README table in the same commit.

## 6. Reader-specific rules

Only relevant when the app starts consuming the engine, but they bind from now:

- **Positions and annotations are keyed by book id.** Never by format, extension, list index or
  slug — see `DECISIONS.md` ADR-0010.
- **A CFI means nothing outside its book.** Do not copy, validate or default one across books.
- **An annotation's id is the client's.** Mint it with `mintId()` at creation, never from an index
  or a counter: a highlight made with no network is queued under that id and the server stores it
  verbatim (ADR-0037). It is a lowercase v4 UUID —
  `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$` — and the route rejects
  anything else with `400`.
- **A page with no text is still a page.** Cover pages are images; "has text" is not a success
  signal.
- **Reading overrides go in the "after" stylesheet** passed to `renderer.setStyles([before, after])`,
  so they survive chapter changes and beat publisher CSS.
- **PDF is a canvas.** Do not promise typography controls there; zoom and an optional invert only.

## 7. Mobile

`mobile/` is a second client on the same visual system, not a second design system. These rules
bind it; the eleven rules above bind `src/` (and, through composition, `app/`).

- **Tokens are generated.** `mobile/theme/tokens.ts` is written by
  `scripts/make-mobile-tokens.mjs` from `src/lib/palette.json`, the `:root`/`.dark` blocks of
  `src/index.css` and `tailwind.config.js`. Regenerate with `npm run tokens:mobile`; never
  hand-edit the output, and never retype a hex — the token guard scans `mobile/` too.
- **Theme through `useTheme`.** Screens read colours, type, spacing and radii from the generated
  tokens via `useTheme`/`ThemeProvider` (`mobile/theme/index.ts`), in light and dark alike.
  Covers keep their colour in both themes, as on the web.
- **Pure `StyleSheet`. No NativeWind**, no CSS-in-JS runtime, no Tailwind classes. State is
  local React state plus the offline provider; there is no state library.
- **12 px is still the floor.** Nothing renders smaller, and the generator refuses a type step
  below it. The display face is the platform serif (`mobile/theme/fonts.ts`); Fraunces and Inter
  do not travel in the APK, so do not name them.
- **No specimen registration.** Mobile screens and components (`mobile/screens/`,
  `mobile/components/`, `mobile/reader/`) are **not** specimens: they get no entry in
  `src/catalog/sections.ts`, no `<Specimen>` in `App.tsx` and no row in the README component
  table. The five registration steps in `AGENTS.md` are for `src/` components only. A new visual
  primitive the sheet needs still belongs in `src/` with its specimen; a phone-only arrangement
  belongs in `mobile/` and is proven by `npm run test:mobile` (and, for native changes, a
  signed release build — ADR-0067), not by the sheet.
- **Reader rules carry over.** Positions and annotations are keyed by book id; the phone writes
  the `locator` dialect and never interprets a CFI (ADR-0066), and an annotation's id is minted
  where it is created. The pure decisions live in `mobile/reader/readerLogic.ts` and
  `mobile/lib/offline/queue.ts` so plain Node tests can reach them.
