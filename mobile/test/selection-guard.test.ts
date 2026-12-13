/// <reference types="node" />
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'

/*
 * The selection-scroll guard, exercised as the script that ships.
 *
 * The guard is a JavaScript string inside the patched `EpubReaderFragment` (see
 * `mobile/patches/README.md`): it is the only place it can live, because the
 * page it has to run in belongs to Readium's navigator, which exposes no way to
 * install a script per resource. Reading the constant out of the patched source
 * keeps this test on the real text — a rule copied here would pass while the
 * script shipped something else.
 *
 * A paginated resource is a strip of CSS columns and the web view's scroll
 * offset is the page, so the Android web view scrolling that offset while a
 * selection handle is dragged paints the strip between two columns. The guard
 * puts the offset back (ADR-0093).
 */
/* a path, not a URL: the mobile tsconfig types `URL` from the DOM, and Node's
   `readFileSync` wants its own (a `URL` from `node:url` does not satisfy it) */
const PATCHED_SOURCE = decodeURIComponent(
  new URL(
    '../node_modules/react-native-readium/android/src/main/java/com/reactnativereadium/reader/EpubReaderFragment.kt',
    import.meta.url,
  ).pathname,
)

/** The patched Kotlin source, or a failure that says why it is missing. */
function patchedReaderSource(): string {
  try {
    return readFileSync(PATCHED_SOURCE, 'utf8')
  } catch {
    throw new Error(
      'react-native-readium is not patched: run `npm --prefix mobile ci` (postinstall applies mobile/patches/).',
    )
  }
}

/** The script the fragment evaluates, or a failure that says why it is missing. */
function selectionScrollGuard(): string {
  const source = patchedReaderSource()
  const match = /private const val SELECTION_SCROLL_GUARD = """\n([\s\S]*?)\n\s*"""/.exec(source)
  if (match === null) {
    throw new Error('EpubReaderFragment.kt has no SELECTION_SCROLL_GUARD constant any more')
  }
  return match[1]
}

/** The page the guard runs in: a scroll box of columns, and a selection. */
function fakePage(options: { scrollLeft?: number; scrollWidth?: number; clientWidth?: number } = {}) {
  type Listener = () => void

  const listeners = new Map<string, Listener[]>()

  const scrollingElement = {
    scrollLeft: options.scrollLeft ?? 0,
    scrollWidth: options.scrollWidth ?? 2880,
    clientWidth: options.clientWidth ?? 412,
    addEventListener(type: string, listener: Listener) {
      listeners.set(type, [...(listeners.get(type) ?? []), listener])
    },
  }

  const state = {
    collapsed: false,
    view: 'readium-paged-on',
    now: 1_000,
  }

  const document = {
    scrollingElement,
    documentElement: { scrollWidth: scrollingElement.scrollWidth, clientWidth: scrollingElement.clientWidth },
    addEventListener(type: string, listener: Listener) {
      scrollingElement.addEventListener(type, listener)
    },
  }

  /* one window object for the whole test: the guard's own flag lives on it,
     which is what makes a second evaluation a no-op in the real page */
  const window = {
    __abSelectionScrollGuard: false,
    getSelection: () => ({ isCollapsed: state.collapsed, rangeCount: state.collapsed ? 0 : 1 }),
    getComputedStyle: () => ({ getPropertyValue: (name: string) => (name === '--USER__view' ? state.view : '') }),
  }

  const dispatch = (type: string) => {
    for (const listener of listeners.get(type) ?? []) listener()
  }

  const install = () =>
    vm.runInNewContext(selectionScrollGuard(), {
      window,
      document,
      Date: { now: () => state.now },
      Math,
    })

  install()

  return {
    install,
    element: scrollingElement,
    state,
    /** the owner drags a handle: a selection exists and the web view moved */
    select: (scrollLeft = scrollingElement.scrollLeft) => {
      state.now += 16
      scrollingElement.scrollLeft = scrollLeft
      dispatch('selectionchange')
    },
    /** the web view scrolls itself, which the guard is there to undo */
    scrollTo: (scrollLeft: number) => {
      state.now += 16
      scrollingElement.scrollLeft = scrollLeft
      dispatch('scroll')
    },
    clearSelection: () => {
      state.now += 16
      state.collapsed = true
      dispatch('selectionchange')
    },
    advance: (ms: number) => {
      state.now += ms
    },
  }
}

test('native installer deduplicates by resource and fails open on injection errors', () => {
  const source = patchedReaderSource()

  assert.match(source, /\.distinctUntilChangedBy\s*\{\s*it\.href\s*\}/)
  assert.match(source, /catch\s*\(cancelled:\s*CancellationException\)\s*\{\s*throw cancelled\s*\}/)
  assert.match(source, /catch\s*\(error:\s*Exception\)/)
  assert.match(source, /Could not install the selection-scroll guard/)
  assert.match(source, /Could not observe EPUB resources for the selection-scroll guard/)
})

test('a dragged handle cannot leave the column the page is on', () => {
  const page = fakePage()
  page.select()

  /* the columns are 411.43 CSS px wide, so the page sits on 0 */
  page.scrollTo(200)
  assert.equal(page.element.scrollLeft, 0)

  /* a page that starts two columns in is pinned there, not at the nearest edge */
  const deeper = fakePage({ scrollLeft: 822.86 })
  deeper.select()
  deeper.scrollTo(900)
  assert.equal(Math.round(deeper.element.scrollLeft), 823)
})

test('the pin starts on a column boundary even if the web view already nudged', () => {
  /* the long-press that opens the selection can move the offset before the
     first `selectionchange` arrives: snapping to the column keeps the page
     where it was read, not at the half-scrolled strip it painted */
  const page = fakePage({ scrollLeft: 300 })
  page.select()
  page.scrollTo(500)
  assert.equal(page.element.scrollLeft, 411.42857142857144)
})

test('a cleared selection, and a scrolling book, are left alone', () => {
  const page = fakePage()
  page.select()
  page.clearSelection()
  page.scrollTo(200)
  assert.equal(page.element.scrollLeft, 200)

  const scrolling = fakePage()
  scrolling.state.view = 'readium-scroll-on'
  scrolling.select()
  scrolling.scrollTo(200)
  assert.equal(scrolling.element.scrollLeft, 200)
})

test('the pin expires, so a page the reader turns is never held back', () => {
  /* two seconds without the selection moving is not a drag any more: the app
     may scroll the page (a TOC jump, a bookmark) and it sticks */
  const page = fakePage()
  page.select()
  page.advance(2_000)
  page.scrollTo(200)
  assert.equal(page.element.scrollLeft, 200)

  /* and the next caret move pins the page again, on the column it reached */
  page.select(500)
  page.scrollTo(560)
  assert.equal(Math.round(page.element.scrollLeft), 411)
})

test('the guard installs once: a second evaluation changes nothing', () => {
  const page = fakePage()
  page.select()
  page.scrollTo(200)
  assert.equal(page.element.scrollLeft, 0)

  /* a repeated install must be a no-op rather than a second pair of listeners —
     one that pinned at a different moment would restore the wrong column */
  page.install()
  page.advance(2_000)
  page.scrollTo(200)
  assert.equal(page.element.scrollLeft, 200)
})
