/**
 * A narrow, hand-written surface for the vendored engine. foliate-js ships no
 * types; this file is the only place that pretends it has them, and it stays
 * out of the vendor tree so updating the SHA never touches app code.
 */

export type FoliateLabel = string | Record<string, string>

export type FoliateTocItem = {
  label?: FoliateLabel
  href: string
  subitems?: FoliateTocItem[] | null
}

export type FoliateSection = {
  id: number | string
  cfi?: string
  size?: number
  /**
   * The section parsed on its own, for a locator that has to be found by its
   * text before the engine can be handed a CFI. Present on an EPUB; a
   * fixed-layout renderer does not offer it.
   */
  createDocument?: () => Promise<Document>
}

export type FoliateBook = {
  metadata?: {
    title?: FoliateLabel
    author?: FoliateLabel | FoliateLabel[]
    language?: string
  }
  toc?: FoliateTocItem[]
  sections: FoliateSection[]
  dir?: string
  /**
   * Every format has one: pdf.js terminates its document and worker, EPUB
   * revokes the cached blob URLs of its loader. `view.close()` does not call
   * it, so an opened book is destroyed explicitly on teardown.
   */
  destroy?: () => void | Promise<void>
}

export type FoliateRelocateDetail = {
  fraction: number
  section: { current: number; total: number }
  location: { current: number; next: number; total: number }
  time: { section: number; total: number }
  tocItem?: { href?: string; label?: FoliateLabel } | null
  pageItem?: { href?: string; label?: string } | null
  cfi: string
  range: Range | null
}

export type FoliateRenderer = HTMLElement & {
  setAttribute(name: string, value: string): void
  /**
   * The engine's own entry point into a section: `view.js` calls it from
   * `init`, `goTo` and `goToFraction` with what `resolveNavigation` answered.
   * The anchor is the place inside the section — a 0–1 fraction for the
   * paginator, ignored by the fixed-layout renderer, which is per-page.
   */
  goTo(target: { index: number; anchor?: number }): Promise<void>
  /** Paginator only: the fixed-layout renderer has no style sheets. */
  setStyles?: (styles: string | [string, string]) => void
  /**
   * The paginator's own page grid, and the numbers its `relocate` fraction is
   * made of (`paginator.js`, `#afterScroll`): `(page - 1) / (pages - 2)`. Absent
   * on the fixed-layout renderer, whose page *is* its section.
   */
  page?: number
  pages?: number
  scrolled?: boolean
  start?: number
  viewSize?: number
}

/**
 * What the engine can be handed: a whole file, or the range-backed file from
 * `range.ts`, which only needs to look like one (`size` and `slice`). A string
 * is foliate's own `fetchFile`, which downloads everything — never used here.
 */
export type FoliateSource =
  | File
  | Blob
  | string
  | {
      readonly size: number
      slice(begin: number, end: number): { arrayBuffer(): Promise<ArrayBuffer> }
    }

export type FoliateView = HTMLElement & {
  book?: FoliateBook
  renderer?: FoliateRenderer
  lastLocation?: FoliateRelocateDetail
  open(source: FoliateSource): Promise<void>
  init(options?: { lastLocation?: string; showTextStart?: boolean }): Promise<void>
  close(): void
  prev(distance?: number): Promise<void>
  next(distance?: number): Promise<void>
  goLeft(): Promise<void>
  goRight(): Promise<void>
  goTo(target: string | number | { fraction: number }): Promise<unknown>
  goToFraction(fraction: number): Promise<void>
  getCFI(index: number, range?: Range | null): string
  resolveNavigation(target: unknown): { index: number; anchor?: unknown } | undefined
  addAnnotation(
    annotation: { value: string } & Record<string, unknown>,
    remove?: boolean,
  ): Promise<{ index: number; label: string } | undefined>
  deleteAnnotation(
    annotation: { value: string },
  ): Promise<{ index: number; label: string } | undefined>
  deselect(): void
}

export const FOLIATE_VIEW_URL = '/vendor/foliate-js/view.js'
export const FOLIATE_OVERLAYER_URL = '/vendor/foliate-js/overlayer.js'

let loading: Promise<void> | null = null

/**
 * `view.js` registers `<foliate-view>`. Load it once, lazily, so opening the
 * library does not download the engine. Concurrent callers share one attempt;
 * a failed attempt is forgotten, so the next book tries again instead of
 * replaying the same rejection until the page is reloaded.
 *
 * A module `<script>` rather than `import()` on purpose: the file lives in
 * `public/`, and Vite's dev server appends `?import` to every dynamic import,
 * which public files answer with a 500. A script tag is also exactly what a
 * public asset is for.
 */
export function loadFoliate(): Promise<void> {
  loading ??= appendEngineScript().catch((failure: unknown) => {
    /* only the attempt that failed is dropped; the rejection still reaches
     * whoever awaited it, so nothing is left unhandled here */
    loading = null
    throw failure
  })

  return loading
}

function appendEngineScript(): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    if (customElements.get('foliate-view')) {
      resolve()
      return
    }

    const script = document.createElement('script')
    script.type = 'module'
    script.src = FOLIATE_VIEW_URL
    script.addEventListener('load', () => {
      customElements.whenDefined('foliate-view').then(() => resolve(), reject)
    })
    script.addEventListener('error', () => {
      script.remove()
      reject(new Error('The reading engine did not load.'))
    })
    document.head.append(script)
  })
}

/* closing is at most once per view; two teardown paths can reach the same one */
const closedViews = new WeakSet<FoliateView>()
const destroyedBooks = new WeakSet<FoliateBook>()

/**
 * Release the engine after a session.
 *
 * `close()` reaches the renderer's private view, which the paginator creates
 * only once its first section has displayed — before that it throws a
 * `TypeError`. It is still attempted: the paginator unobserves itself and
 * drops its media-query listener before the statement that throws, so a
 * failed close releases more than skipping it would. A view that closed is
 * never closed twice; one that threw stays retryable.
 *
 * The book is never destroyed by `close()`, yet it owns the pdf.js document
 * and worker and the EPUB blob URLs, so it is destroyed explicitly, once per
 * book.
 *
 * Nothing here may throw: it runs from an effect cleanup, where a throw would
 * skip the rest of the teardown. (The vendored paginator still leaks a
 * `ResizeObserver` on its container — `paginator.js:558` observes it,
 * `destroy()` only unobserves the paginator itself. Not ours to patch.)
 */
export function releaseFoliateView(view: FoliateView): void {
  if (!closedViews.has(view)) {
    try {
      view.close()
      closedViews.add(view)
    } catch {
      /* the renderer never initialised; the book can still be freed */
    }
  }

  const book = view.book
  if (!book || destroyedBooks.has(book)) return
  destroyedBooks.add(book)

  try {
    const pending: unknown = book.destroy?.()
    if (pending) void Promise.resolve(pending).catch(() => undefined)
  } catch {
    /* a book that failed mid-open */
  }
}

export function createFoliateView(): FoliateView {
  return document.createElement('foliate-view') as FoliateView
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

/**
 * Where inside the section the visible page sits, 0–1.
 *
 * `view.js` re-emits only the whole-book fraction, which each engine weighs
 * differently; the place inside the section is what the two agree on, and it is
 * the paginator's own number — `(page - 1) / (pages - 2)` for a paginated
 * section, `start / viewSize` for a scrolled one (ADR-0089). It is read from the
 * renderer's public accessors rather than from its `relocate` event, which
 * `view.js` has already rewritten by the time the reader hears it.
 *
 * `undefined` when the renderer has no page grid to read — a fixed-layout EPUB
 * or a PDF, whose section *is* a page — or when the section is too short to have
 * one, and every caller treats that as "this writer measured none".
 */
export function chapterFractionOf(view: FoliateView): number | undefined {
  const renderer = view.renderer
  if (!renderer) return undefined

  if (renderer.scrolled) {
    const { start, viewSize } = renderer
    if (typeof start !== 'number' || typeof viewSize !== 'number' || viewSize <= 0) {
      return undefined
    }
    return clamp01(start / viewSize)
  }

  const { page, pages } = renderer
  if (typeof page !== 'number' || typeof pages !== 'number') return undefined
  const textPages = pages - 2
  if (!Number.isFinite(textPages) || textPages <= 0) return undefined
  return clamp01((page - 1) / textPages)
}

export function tocLabel(label: FoliateLabel | undefined): string {
  if (!label) return 'Untitled'
  if (typeof label === 'string') return label
  return label[Object.keys(label)[0] ?? ''] ?? 'Untitled'
}
