import { openPdfRange } from './reader/range'

/**
 * A PDF has no jacket in the file: page one *is* the cover, and the only way to
 * see it is to paint it (ADR-0045). The renderer is already on the device —
 * `pdf.js` is vendored under `public/vendor/foliate-js/` for the reader — so the
 * picture is drawn where it is opened: in the browser, with no dependency and
 * no rasteriser on the VPS. The bytes land in the book's own image slot through
 * the route ADR-0044 already ships, which means the shelf, the drawer, the
 * browser's HTTP cover cache and Remove image all work unchanged.
 */

/** Where the pinned renderer and its assets live, as `public/` paths. */
const PDFJS_MODULE_URL = '/vendor/foliate-js/pdf.js'
const PDFJS_BASE = '/vendor/foliate-js/vendor/pdfjs/'

/**
 * A jacket is drawn at 320–420 px wide on the shelf, so 640 is already beyond
 * what any device shows; the height cap keeps a poster-shaped page from costing
 * a phone four megapixels for a thumbnail.
 */
const TARGET_WIDTH = 640
const MAX_HEIGHT = 900
const MAX_SCALE = 2
const JPEG_QUALITY = 0.85

/**
 * How long the document may take to open. `PDFDataRangeTransport.abort()` is a
 * no-op in this build, so a window that failed would leave `getDocument`
 * waiting on bytes that are never coming — and the dialog's button waiting with
 * it. A page still arriving after this is closed instead of drawn.
 */
const OPEN_DEADLINE = 20_000

/**
 * A page that is one flat colour is not a cover — a title page with no title, a
 * separator, a scan that failed. Uploading it would hide the generated jacket
 * behind a blank rectangle, so it is refused instead.
 */
const FLAT_STDDEV = 5

/* The narrow surface this file uses, in the same spirit as `reader/foliate.ts`:
 * the vendored engine ships no types, and this is the only place that pretends. */
type PdfViewport = { width: number; height: number }

type PdfPage = {
  getViewport(params: { scale: number }): PdfViewport
  render(params: {
    canvasContext: CanvasRenderingContext2D
    viewport: PdfViewport
  }): { promise: Promise<void> }
  cleanup?(): void
}

type PdfDocument = {
  getPage(index: number): Promise<PdfPage>
  destroy(): Promise<void>
}

type PdfDataRangeTransport = {
  requestDataRange?: (begin: number, end: number) => void
  onDataRange(begin: number, chunk: ArrayBuffer | Uint8Array): void
  abort(): void
}

type PdfJsLib = {
  getDocument(source: Record<string, unknown>): { promise: Promise<PdfDocument> }
  PDFDataRangeTransport: new (length: number, initialData: Uint8Array[]) => PdfDataRangeTransport
}

let loading: Promise<PdfJsLib> | null = null

/**
 * `pdf.js` is foliate's own module: it configures the worker and the asset base
 * (the patch ADR-0015 records) and leaves the library on `globalThis.pdfjsLib`.
 * The reader loads `view.js`, which pulls it in as a side effect; a cover needs
 * the renderer and nothing else, so this loads the smaller module directly.
 *
 * A module `<script>` rather than `import()`: the file lives in `public/`, and
 * Vite's dev server appends `?import` to every dynamic import, which a public
 * file answers with a 500.
 */
export function loadPdfJs(): Promise<PdfJsLib> {
  loading ??= appendPdfJs().catch((failure: unknown) => {
    /* only the failed attempt is dropped, so the next cover tries again */
    loading = null
    throw failure
  })

  return loading
}

function appendPdfJs(): Promise<PdfJsLib> {
  const loaded = pdfjsGlobal()
  if (loaded) return Promise.resolve(loaded)

  return new Promise<PdfJsLib>((resolve, reject) => {
    const script = document.createElement('script')
    script.type = 'module'
    script.src = PDFJS_MODULE_URL
    script.addEventListener('load', () => {
      const library = pdfjsGlobal()
      if (library) resolve(library)
      else reject(new Error('The PDF renderer loaded without a library.'))
    })
    script.addEventListener('error', () => {
      script.remove()
      reject(new Error('The PDF renderer did not load.'))
    })
    document.head.append(script)
  })
}

function pdfjsGlobal(): PdfJsLib | null {
  return (globalThis as { pdfjsLib?: PdfJsLib }).pdfjsLib ?? null
}

/** Imports go up one at a time; two pages painted at once is a stutter, not a speed-up. */
let chain: Promise<unknown> = Promise.resolve()

/**
 * Page one of a PDF as a JPEG `File`, or `null` when the page has nothing worth
 * showing. Never throws for a page it cannot paint — the generated jacket is a
 * good answer — but a network or auth failure still reaches the caller, which
 * knows what to do with it.
 */
export function renderPdfCover(book: { id: number; size: number }): Promise<File | null> {
  const next = chain.then(
    () => render(book),
    () => render(book),
  )

  chain = next.catch(() => undefined)
  return next
}

async function render(book: { id: number; size: number }): Promise<File | null> {
  const pdfjs = await loadPdfJs()

  /*
   * The same source the reader opens: byte ranges over the authenticated file
   * route, so a 200 MB PDF costs the windows its first page needs and not the
   * file (ADR-0033). foliate builds this transport the same way.
   */
  const file = await openPdfRange(book.id, book.size)
  const transport = new pdfjs.PDFDataRangeTransport(file.size, [])

  transport.requestDataRange = (begin, end) => {
    file.slice(begin, end).arrayBuffer().then(
      (chunk) => transport.onDataRange(begin, chunk),
      () => transport.abort(),
    )
  }

  const opening = pdfjs.getDocument({
    range: transport,
    cMapUrl: `${PDFJS_BASE}cmaps/`,
    standardFontDataUrl: `${PDFJS_BASE}standard_fonts/`,
    isEvalSupported: false,
  }).promise

  try {
    const pdf = await within(opening, OPEN_DEADLINE)

    try {
      const page = await pdf.getPage(1)

      try {
        return await paint(page)
      } finally {
        page.cleanup?.()
      }
    } finally {
      await pdf.destroy()
    }
  } catch (failure) {
    /* a document that turns up after the deadline is closed, never leaked */
    if (failure instanceof Timeout) {
      void opening.then(
        (pdf) => pdf.destroy(),
        () => undefined,
      )
    }
    throw failure
  }
}

class Timeout extends Error {}

function within<T>(pending: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Timeout('The PDF did not answer in time.')), ms)

    pending.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (failure: unknown) => {
        clearTimeout(timer)
        reject(failure instanceof Error ? failure : new Error(String(failure)))
      },
    )
  })
}

async function paint(page: PdfPage): Promise<File | null> {
  const unscaled = page.getViewport({ scale: 1 })
  if (unscaled.width < 1 || unscaled.height < 1) return null

  const scale = Math.min(
    TARGET_WIDTH / unscaled.width,
    MAX_HEIGHT / unscaled.height,
    MAX_SCALE,
  )
  const viewport = page.getViewport({ scale })

  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(viewport.width))
  canvas.height = Math.max(1, Math.round(viewport.height))

  const context = canvas.getContext('2d')
  if (!context) return null

  await page.render({ canvasContext: context, viewport }).promise
  if (isFlat(context, canvas.width, canvas.height)) return null

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY)
  })

  return blob ? new File([blob], 'page-1.jpg', { type: 'image/jpeg' }) : null
}

/** Sampled, not exhaustive: every tenth pixel answers "is anything drawn here". */
function isFlat(context: CanvasRenderingContext2D, width: number, height: number): boolean {
  const pixels = context.getImageData(0, 0, width, height).data
  const step = 10 * 4

  let count = 0
  let sum = 0
  let squares = 0

  for (let index = 0; index + 3 < pixels.length; index += step) {
    const luminance =
      0.2126 * pixels[index] + 0.7152 * pixels[index + 1] + 0.0722 * pixels[index + 2]
    count += 1
    sum += luminance
    squares += luminance * luminance
  }

  if (count === 0) return true

  const mean = sum / count
  const variance = squares / count - mean * mean

  return Math.sqrt(Math.max(0, variance)) < FLAT_STDDEV
}
