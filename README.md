# Library — component sheet

Virtual library (EPUB / PDF) as a **list of isolated components**, not a mounted app.
React 19 + TypeScript + Vite + Tailwind 3, with light and dark themes.

## Getting started

```bash
npm install
npm run dev           # http://localhost:5173
npm run build         # check:tokens && tsc --noEmit && vite build
npm run check:tokens  # token guard (runs as part of build)
```

## Themes

- `ThemeToggle` (sun / moon) lives in the header and also shows up as a specimen in `Frame`.
- The theme is applied with the `dark` class on `<html>`; colors come from CSS variables
  declared in `src/index.css` (`:root` and `.dark`). Components carry no `dark:` except for
  the tints of small surfaces (badges, search field, active navigation).
- Persisted in `localStorage` (`library-theme`). With no stored choice it follows
  `prefers-color-scheme`. An inline script in `index.html` sets the theme before the first
  paint, so there is no light flash.
- Covers and spines keep their jacket color in both themes: they are "objects", not
  interface surfaces.

| Token | Light | Dark | Usage |
| --- | --- | --- | --- |
| `canvas` | `#EDE9DE` | `#141A14` | Page background |
| `paper` | `#FAF8F1` | `#1F261F` | Cards and surfaces |
| `shell` | `#F4F1E7` | `#1A211A` | Panels, controls, stage |
| `page` | `#FAF8F1` | `#242C24` | Reader page |
| `ink` | `#2B3127` | `#EDE8DA` | Primary text |
| `ink-soft` | `#5C6653` | `#B9C0AF` | Secondary text |
| `ink-muted` | `#626A5B` | `#9AA390` | Labels and metadata |
| `line` | `#E1DAC9` | `#353D33` | Borders and separators |
| `accent` | `#4F5D43` | `#BED2BA` | Accent, focus, primary button |
| `on-accent` | `#FAF8F1` | `#151B15` | Text over `accent` |
| `danger` | `#8A5344` | `#E3B7A6` | Errors, destructive actions |
| `wash` | `#E6ECDC` | `#2A3329` | Control hover |
| `plank` | `#D7CBB2` | `#423C2E` | Shelf front |
| `plank-top` | `#EBE4D3` | `#564F3C` | Shelf top edge |
| `scrim` | `#2B3127` | `#050805` | Modal veil |

## Palette

The five colors from the brief stay exact on covers, spines and brand accents. They live in
`src/lib/palette.json`, the single source of truth imported by `tailwind.config.js`, `App.tsx`,
`Wordmark` and `lib/books.ts`.

| Name | HEX | Usage |
| --- | --- | --- |
| Axolotl | `#6A7A5A` | Accent, spines, brand |
| Morning Blue | `#8DAF9B` | Avatar, soft icons |
| Jet Stream | `#BED2BA` | Accent in dark, fields, progress |
| Dark Vanilla | `#D7CBB2` | Shelf, aged paper |
| Opal | `#AAC4BC` | Borders, progress tracks |

In the interface the accent deepens to `#4F5D43` to meet AA contrast in light mode, and rises to
Jet Stream in dark mode.

## Typography

The whole scale lives in `tailwind.config.js` (`theme.fontSize`, `letterSpacing` and
`lineHeight`). Components carry no `text-[9px]` or `tracking-[0.18em]`: they use the token.
Tailwind's default ramp is disabled, so `text-xs` / `text-sm` / `text-base` do not exist.

**12px is the floor.** Nothing in the interface renders smaller: the old `micro` (6px),
`tiny` (7px), `label` (8px) and `body-sm` (12.5px) steps were folded into `eyebrow` and
`body`, and the fluid cover/page sizes carry a `clamp()` minimum of 12px.

| Token | Size | Line height | Usage |
| --- | --- | --- | --- |
| `text-eyebrow` | 12px | 1.35 | mono small-caps labels, badges, spine metadata, folio (the most used) |
| `text-caption` | 12.5px | 1.3 | chips, `Kbd`, page counter, palette hex |
| `text-meta` | 13px | 1.45 | secondary text, hints, tooltips, alert/dialog body |
| `text-body` | 14px | 1.55 | controls, buttons, paragraphs, list options |
| `text-title-sm` | 15px | 1.15 | compact preview, active spine |
| `text-lead` | 16px | 1.5 | inputs (avoids iOS zoom) and smaller titles |
| `text-title` | 17px | 1.3 | card title, expanded preview |
| `text-subtitle` | 19px | 1.25 | dialog title, empty state |
| `text-headline` | 20px | 1.15 | wordmark |
| `text-display` | 22px | 1.15 | section title of the sheet |

Fluid scale (self-sized blocks, not the viewport):

| Token | Size | Usage |
| --- | --- | --- |
| `text-hero` | `clamp(2.8rem, 8vw, 4.4rem)` | sheet headline |
| `text-cover-title` | `clamp(13px, 13.5cqw, 34px)` | title inside the cover |
| `text-cover-meta` | `clamp(12px, 4.4cqw, 15px)` | author / format on the cover |
| `text-page-title` | `clamp(13px, 6.4cqw, 26px)` | reader page title |
| `text-page-kicker` | `clamp(13px, 4.4cqw, 22px)` | chapter numeral |

Below ~72px of cover width 12px type no longer fits, so `CoverArt` drops its lettering
(container query on `.cover-type` in `src/index.css`) and keeps only the motif, edge and
progress bar. That is the only place where text disappears instead of shrinking.

Other tokens in the same file:

- `tracking-tighter/tight/snug` (display) and `tracking-wide/wider/widest/caps/eyebrow/index`
  (mono small caps).
- `leading-flat/cover/display/heading/body` for line heights outside the ramp.
- `duration-fast` (200) / `base` (300) / `slow` (500) and `ease-soft`.
- `z-header` (30) / `popover` (40) / `overlay` (50).
- "Object" colors, fixed in both themes: `cover-paper`, `cover-edge`, `cover-accent`,
  `tint-ink`, `vanilla-ink`, `vanilla-ink-dark`.
- `shadow-soft/lift/book` plus details `tab/knob/key/page/page-dark/gutter/spine-line/shelf-top/shelf/plank`.
- `aspect-paper` (1 / 1.414) and `aspect-cover` (2 / 3).
- `max-w-sheet` (1240px) and `max-w-panel` (560px).

`npm run check:tokens` (part of `npm run build`) fails if a `text-[…]`, a `tracking-[…]`, a raw
duration, a raw z-index, a raw shadow or an inline hex in a `.tsx` comes back.

## Visual rules

- No gradients. Depth with soft shadows and flat color planes.
- Covers generated from the palette (type + one linear motif). Zero external images.
- Icon first. Text only when essential: titles, file names, states.
- Hover = short lift + shadow. No long animations, no bounce.
- Visible focus everywhere, focus trap and `Esc` in the modal, `prefers-reduced-motion` respected.
- Selected state fills with `accent`, never marked by faint color alone.

## Components

The sheet shows 37 specimens. `CoverArt`, `ProgressBar`/`ProgressRing` and `PreviewSheet` appear
inside other components and can also be used on their own. `Badge` is the generic marker;
`FileBadge` remains the file-format one. Sections 06–08 (`Primitives`, `Inputs`, `Overlays`) are
the generic kit, with no dependency on the book domain.

| Component | File | Main props |
| --- | --- | --- |
| `Wordmark` | `components/Wordmark.tsx` | `size` |
| `SidebarNav` | `components/SidebarNav.tsx` | `current`, `book`, `onNav` |
| `AvatarButton` | `components/AvatarButton.tsx` | `name` |
| `SegmentedTabs` | `components/SegmentedTabs.tsx` | `tabs`, `value`, `onChange` |
| `SearchField` | `components/SearchField.tsx` | `placeholder` |
| `FilterChips` | `components/FilterChips.tsx` | `items`, `value`, `onChange` |
| `ThemeToggle` | `components/ThemeToggle.tsx` | `className` |
| `BookCover` | `components/BookCover.tsx` | `book`, `progress`, `interactive`, `onClick` |
| `CoverArt` | `components/CoverArt.tsx` | `book`, `progress` (non-interactive cover) |
| `Shelf` | `components/Shelf.tsx` | `title`, `books`, `onOpen`, `progress`, `action` |
| `SpineShelf` | `components/SpineShelf.tsx` | `books`, `onOpen`, `initialId` |
| `ProgressBar` | `components/Progress.tsx` | `value` (0–1) |
| `ProgressRing` | `components/Progress.tsx` | `value`, `size`, `strokeWidth` |
| `ContinueReadingCard` | `components/ContinueReadingCard.tsx` | `book`, `onOpen` |
| `FileBadge` | `components/FileBadge.tsx` | `format`, `size` |
| `Dropzone` | `components/Dropzone.tsx` | `onFiles`, `forceDragging` |
| `UploadRow` | `components/UploadRow.tsx` | `name`, `format`, `progress`, `state`, `onCancel` |
| `BookPage` | `components/BookPage.tsx` | `book`, `number` |
| `ReaderToolbar` | `components/ReaderToolbar.tsx` | `page`, `pages`, `onPrev`, `onNext`, `bookmarked`, `onBookmark` |
| `PreviewSheet` | `components/PreviewSheet.tsx` | `book`, `compact`, `onClose`, `onExpand`, `keyboard` |
| `PreviewModal` | `components/PreviewModal.tsx` | `book`, `onClose` |
| `Button` | `components/Button.tsx` | `variant`, `icon` |
| `IconButton` | `components/Button.tsx` | `label`, `variant`, `size` |
| `Toast` | `components/Toast.tsx` | `message`, `onUndo` |
| `EmptyState` | `components/EmptyState.tsx` | `onUpload` |
| `Badge` | `components/Badge.tsx` | `tone`, `size`, `dot`, `icon` |
| `Kbd` | `components/Kbd.tsx` | `children` |
| `Divider` | `components/Divider.tsx` | `label`, `orientation` |
| `Card` | `components/Card.tsx` | `eyebrow`, `title`, `actions`, `footer` |
| `Alert` | `components/Alert.tsx` | `tone`, `title`, `action`, `onDismiss` |
| `Tooltip` | `components/Tooltip.tsx` | `label`, `side` |
| `Skeleton` | `components/Skeleton.tsx` | `variant` (`line`, `block`, `circle`, `cover`) |
| `TextField` | `components/TextField.tsx` | `label`, `hint`, `error`, `icon` |
| `Textarea` | `components/Textarea.tsx` | `label`, `hint`, `maxLength` |
| `Select` | `components/Select.tsx` | `label`, `options` |
| `Switch` | `components/Switch.tsx` | `label`, `description`, `checked`, `onChange` |
| `Checkbox` | `components/Checkbox.tsx` | `label`, `description`, `checked`, `onChange` |
| `RadioGroup` | `components/RadioGroup.tsx` | `label`, `options`, `value`, `onChange` |
| `DropdownMenu` | `components/DropdownMenu.tsx` | `label`, `trigger`, `items`, `align` |
| `Dialog` | `components/Dialog.tsx` | `open`, `title`, `description`, `onClose`, `footer` |

Sheet composition: `catalog/Specimen.tsx` (frame) and `catalog/Specimens.tsx` (stateful demos).
The generic kit demos live in `catalog/GenericSpecimens.tsx`.

## Data and limits

- `lib/books.ts` holds the 12 sample books and the six cover tones.
- Upload is **simulated**: `Dropzone` accepts `.epub` and `.pdf`, but progress is generated in
  the catalog with a timer. No file parsing.
- The preview is **simulated**: pages with text bars. No `pdf.js` or `epub.js`.
- For real covers: replace the contents of `CoverArt` with `<img src={book.cover} />` keeping
  the `aspect-cover` and the box `ring`.

## Structure

```
src/
  App.tsx                 component sheet (sticky index + sections + theme toggle)
  components/             37 reusable components
  catalog/                Specimen, Section, SpecimenGrid and stateful demos
    Specimens.tsx         demos for the book components
    GenericSpecimens.tsx  demos for Primitives, Inputs and Overlays
  lib/
    books.ts              mock + cover tones
    palette.json          the five brand colors (shared with tailwind.config.js)
    theme.tsx             ThemeProvider, useTheme
    useFocusTrap.ts       trapped focus and Esc for Dialog and PreviewModal
    cn.ts
scripts/
  check-tokens.mjs        guard against off-scale type, motion, layers and colors
```
