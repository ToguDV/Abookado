/*
 * The shell cache: this worker is what makes the app installable and what lets
 * it boot with the network off. It caches the shell (one document, the icons,
 * every same-origin asset the app asked for) and book covers — never the API
 * and never book bytes.
 *
 * Book bytes are not here on purpose: a 89 MB PDF in the Cache API would be a
 * second copy of `data/books/` with no way to evict a single book, so an
 * explicit download lives in IndexedDB instead (`app/lib/offlineStore.ts`). The
 * catalogue, the session and the reading position are also the app's, not this
 * worker's: `/api/*` goes straight to the network — one exception, book covers —
 * so nothing stale can be mistaken for a fresh answer (ADR-0031).
 *
 * Bump VERSION when the shell changes shape; the old caches are dropped on
 * activate. Covers survive a version bump: they are immutable per address, and
 * the address carries the jacket's version (ADR-0044). A bump is also what
 * evicts a `/` entry an older worker stored from a `/components/` visit.
 */
const VERSION = 'v6'
const SHELL = `library-shell-${VERSION}`
const COVERS = 'library-covers'

/*
 * The reading engine's own modules, precached because a book saved for offline
 * must open on the first visit that tries, not only after a book was read
 * online once. `view.js` imports the format handlers dynamically, so leaving
 * them out would cache the entry point and nothing it needs.
 *
 * `vendor/pdfjs/` is not here on purpose: it is 5.3 MB and a reader who never
 * opens a PDF should not pay for it, nor should the install wait on it. It is
 * warmed when a PDF is saved (`PDFJS`, below) — ADR-0036.
 * `public/vendor/foliate-js/VENDORED.md` says to keep these lists in sync when
 * the engine is re-vendored.
 */
const ENGINE = [
  'view.js',
  'epub.js',
  'epubcfi.js',
  'overlayer.js',
  'progress.js',
  'text-walker.js',
  'uri-template.js',
  'paginator.js',
  'fixed-layout.js',
  'footnotes.js',
  'search.js',
  'tts.js',
  'mobi.js',
  'fb2.js',
  'comic-book.js',
  'pdf.js',
  'vendor/zip.js',
  'vendor/fflate.js',
].map((file) => `/vendor/foliate-js/${file}`)

const SHELL_URLS = [
  '/',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/icon-maskable-512.png',
  ...ENGINE,
]

/*
 * Every PDF needs these four, so saving a PDF is the moment to fetch them: the
 * renderer, its worker and the two style sheets it reads at module load.
 */
const PDFJS_CORE = [
  'pdf.mjs',
  'pdf.worker.mjs',
  'text_layer_builder.css',
  'annotation_layer_builder.css',
].map((file) => `/vendor/foliate-js/vendor/pdfjs/${file}`)

/*
 * The standard 14 fonts, unembedded: what a document that names Helvetica and
 * ships no font file needs before it can draw a glyph. 804 KB for the set.
 *
 * `cmaps/` (169 files, 1.7 MB) stays out: only a CID-keyed CJK font needs one,
 * pdf.js asks for the single file it needs, and the fetch handler caches it on
 * the first online open. A CJK PDF saved offline therefore breaks on its first
 * offline open — a recorded edge, not a silent one (ADR-0036).
 */
const PDFJS_FONTS = [
  'FoxitDingbats.pfb',
  'FoxitFixed.pfb',
  'FoxitFixedBold.pfb',
  'FoxitFixedBoldItalic.pfb',
  'FoxitFixedItalic.pfb',
  'FoxitSerif.pfb',
  'FoxitSerifBold.pfb',
  'FoxitSerifBoldItalic.pfb',
  'FoxitSerifItalic.pfb',
  'FoxitSymbol.pfb',
  'LiberationSans-Bold.ttf',
  'LiberationSans-BoldItalic.ttf',
  'LiberationSans-Italic.ttf',
  'LiberationSans-Regular.ttf',
].map((file) => `/vendor/foliate-js/vendor/pdfjs/standard_fonts/${file}`)

const PDFJS = [...PDFJS_CORE, ...PDFJS_FONTS]

/** `GET /api/books/:id/cover` is the only API answer worth keeping. */
const COVER_PATH = /^\/api\/books\/\d+\/cover$/

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL)
      /* one at a time and tolerant: a single 404 must not block the install */
      await Promise.all(
        SHELL_URLS.map((url) =>
          cache.add(new Request(url, { cache: 'reload' })).catch(() => undefined),
        ),
      )
      await self.skipWaiting()
    })(),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys()
      await Promise.all(
        names
          .filter((name) => name.startsWith('library-shell-') && name !== SHELL)
          .map((name) => caches.delete(name)),
      )
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return

  const url = new URL(request.url)
  /* the fonts CDN and anything else off-origin: the network, or nothing */
  if (url.origin !== self.location.origin) return

  if (url.pathname.startsWith('/api/')) {
    if (COVER_PATH.test(url.pathname)) {
      event.respondWith(coverFirst(request, COVERS))
    }
    /* every other API call stays live: a cached `401` or catalogue is worse
       than an honest failure the app can explain */
    return
  }

  if (request.mode === 'navigate') {
    /* only `/` is a navigable shell: this worker also sees `/components/`
       (same origin, same scope), and caching that document under `/` would
       leave the installed app booting the sheet offline. Every other path
       goes to the network untouched — never cached, and never answered
       offline with the cached `/` document */
    if (url.pathname === '/') {
      event.respondWith(navigationFirst(request))
    }
    return
  }

  event.respondWith(staleWhileRevalidate(request))
})

/**
 * The visit that installs this worker fetched its assets before the worker
 * existed, so the page hands them over once it is controlled. Without this the
 * first offline boot would have the document and none of the scripts.
 */
self.addEventListener('message', (event) => {
  const data = event.data
  if (!data || typeof data.type !== 'string') return

  if (data.type === 'library-warm-shell' && Array.isArray(data.urls)) {
    event.waitUntil(warm(data.urls))
    return
  }

  /* posted by the app when a PDF is saved for offline: best effort, and a
     no-op for any file already in the cache (ADR-0036) */
  if (data.type === 'library-warm-pdf') {
    event.waitUntil(warm(PDFJS))
  }
})

async function warm(urls) {
  const cache = await caches.open(SHELL)

  await Promise.all(
    urls.map(async (url) => {
      /* the page hands over absolute URLs, the precache lists hold paths */
      const target = new URL(url, self.location.origin)
      if (target.origin !== self.location.origin) return
      /* book bytes and JSON are the app's business, never this cache's */
      if (target.pathname.startsWith('/api/') || target.pathname === '/sw.js') return
      if (await cache.match(target.href, { ignoreVary: true })) return

      try {
        const response = await fetch(target.href)
        if (response.ok) await cache.put(target.href, response.clone())
      } catch {
        /* a resource that vanished is not a reason to fail the handover */
      }
    }),
  )
}

/**
 * A cover never changes under one address, so the cache wins and the network
 * only fills it. The app folds the jacket's version into the URL, so a replaced
 * image is a new address, and the one the book no longer asks for is dropped
 * here — a library edited often would otherwise keep every image it ever had.
 * The app has the generated jacket as its fallback, so an offline cover that
 * was never saved is not an error (ADR-0044).
 */
async function coverFirst(request, cacheName) {
  const cache = await caches.open(cacheName)
  const hit = await cache.match(request, { ignoreVary: true })
  if (hit) return hit

  try {
    const response = await fetch(request)
    if (!response.ok) return response

    await cache.put(request, response.clone())

    const pathname = new URL(request.url).pathname
    const keys = await cache.keys()
    await Promise.all(
      keys
        .filter((key) => key.url !== request.url && new URL(key.url).pathname === pathname)
        .map((key) => cache.delete(key)),
    )

    return response
  } catch {
    return unavailable()
  }
}

/** Offline and never saved: an honest answer the image can fail on. */
function unavailable() {
  return new Response('', { status: 504, statusText: 'Offline' })
}

/**
 * Network first so a reload always gets the current document (`?book=12` is a
 * navigation too), and the cached document when the network is gone. The
 * fetch handler routes only `/` here, so storing under `/` is safe: it is the
 * same HTML, and the query string is the app's business.
 */
async function navigationFirst(request) {
  const cache = await caches.open(SHELL)

  try {
    const response = await fetch(request)
    if (response.ok) await cache.put('/', response.clone())
    return response
  } catch (error) {
    const shell = await cache.match('/', { ignoreVary: true })
    if (shell) return shell
    throw error
  }
}

/** Hashed build assets and vendored modules: serve from cache, refresh behind. */
async function staleWhileRevalidate(request) {
  const cache = await caches.open(SHELL)
  const hit = await cache.match(request, { ignoreVary: true })

  const update = fetch(request)
    .then(async (response) => {
      if (response.ok) await cache.put(request, response.clone())
      return response
    })
    .catch(() => null)

  if (hit) {
    void update
    return hit
  }

  const response = await update
  if (response) return response
  throw new Error('offline and not cached')
}
