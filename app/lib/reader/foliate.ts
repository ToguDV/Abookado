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
  /** Paginator only: the fixed-layout renderer has no style sheets. */
  setStyles?: (styles: string | [string, string]) => void
}

export type FoliateView = HTMLElement & {
  book?: FoliateBook
  renderer?: FoliateRenderer
  lastLocation?: FoliateRelocateDetail
  open(source: File | Blob | string): Promise<void>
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
 * library does not download the engine.
 *
 * A module `<script>` rather than `import()` on purpose: the file lives in
 * `public/`, and Vite's dev server appends `?import` to every dynamic import,
 * which public files answer with a 500. A script tag is also exactly what a
 * public asset is for.
 */
export function loadFoliate(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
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
    script.addEventListener('error', () => reject(new Error('The reading engine did not load.')))
    document.head.append(script)
  })

  return loading
}

export function createFoliateView(): FoliateView {
  return document.createElement('foliate-view') as FoliateView
}

export function tocLabel(label: FoliateLabel | undefined): string {
  if (!label) return 'Untitled'
  if (typeof label === 'string') return label
  return label[Object.keys(label)[0] ?? ''] ?? 'Untitled'
}
