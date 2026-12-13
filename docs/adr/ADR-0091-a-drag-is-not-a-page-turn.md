# ADR-0091 — A drag is not a page turn

**Status** Accepted · 2026-12-13 · amends ADR-0085's reach

**Context.** Dragging either end of a selection on Android makes the selection blink: the page goes
blank for a frame or two, repeatedly, and settles as soon as the handle is let go. It is
intermittent — the same book, the same page, sometimes not at all — which is why it was first read
as tabs or hard line breaks in the EPUB.

The engine's layout is what makes it visible. `readerPreferences` pins `scroll: false`, so Readium
3.3.0 paginates a reflowable resource as a **strip of CSS columns**, one viewport-wide column per
page: `document.scrollingElement.scrollLeft` *is* the page number, `pageWidth` is
`Android.getViewportWidth() / window.devicePixelRatio`, and `snapCurrentOffset()` puts the offset
back on a column boundary. Readium turns a page by scrolling that strip, so the viewport is the
pagination.

The Android WebView scrolls that viewport **by itself** while a selection handle is dragged. Readium
has hit this twice: #325 was mitigated by PR #502, and the mitigation is `R2BasicWebView.onOverScrolled`
returning early while `isSelecting` — which stops the app being *told* about the scroll, not the
scroll. #746 and #765 were closed pointing at Chromium ([40889650]); the maintainer's position is
that the fix has to come from the WebView (`isSelecting` is set from the page's own
`selectionchange`, so the guard cannot even see the frame it would have to cancel). An offset left
between two columns paints a strip with no text on it until the offset is snapped back, which is the
blank frame; the handles are re-attached to a caret that moved with it.

**Measured, and what was not.** The reported book (`El diario de un hombre decepcionado`) was opened
on the emulator the host keeps for short visual checks, and the live resource was driven through the
WebView's own DevTools socket (`setWebContentsDebuggingEnabled(BuildConfig.DEBUG)`): chapter 1907 is
7 columns of 411.43 CSS px, and across fourteen handle drags the page's `selectionchange` events kept
the selection non-collapsed the whole time (`scrollLeft` stayed 0) — the DOM was never reset, so the
blink is a composited frame, not a selection that collapses. The flicker itself did **not** reproduce
there: it is intermittent on a device and the emulator renders in software, which drops to ~5 fps and
cannot witness a 1–2 frame drop-out. What the engine's code settles regardless is the half that is
the app's: `R2BasicWebView.onScrollChanged` → `notifyCurrentLocation` reports a mid-column offset as
a **new locator**, and the reader treated every report as a page turn.

**Decision.**

- **A reported place is not a capture while the owner is holding words.** `openingVerdict` reads
  `selecting` first and answers the new reason `'selecting'`: no write, nothing remembered, nothing
  armed — a drag cannot date a mid-column offset as the newest position across devices (`progress`
  ordering is capture-time, ADR-0040, ADR-0085).
- **The reader's own chrome does not follow it either.** The verdict carries `follow`, false only
  for `'selecting'`, and `handleLocationChange` returns on it before `setCurrentLocator`: the footer's
  page number and the progress bar stay where the reader is, and the drag no longer forces a React
  render (and a layout pass) under the handles every time the viewport moves.
- **The selection is reported, never polled by us.** `onSelectionChange` is wired to
  `selectionActive`, which writes a ref: the library already polls a selection every 500 ms
  (`BaseReaderFragment.startSelectionMonitoring`), so asking for the event costs no extra work and
  the flag costs no render. The clear arrives as an event with neither a locator nor words, which is
  what ends the rule.
- **Nothing about the WebView's own scroll is touched.** This is the app's half, not the engine's;
  the blank frame is gap 9 until Chromium fixes it.

**Rejected.**

- **Read by scrolling, which the reports say is immune.** It is, and it is not the reader: paginated
  is the desktop's shape and the reason a tap turns a page here (`readerPreferences`'s own comment).
  Trading the reading surface for one WebView bug is the larger regression.
- **Patch `react-native-readium` to pin the page's offset during a drag.** Not impossible — the
  package is patchable (`mobile/patches/README.md`) and `EpubNavigatorFragment.evaluateJavascript` is
  public — but the guard would have to be installed into *every* resource, the package exposes no
  injection point, and Readium's `R2BasicWebView` is an `internal` class inside a Maven artifact.
  A fork of that, justified by a symptom nobody can reproduce on demand, is not a first move.
- **Ignore it.** Every drag longer than the 900 ms capture debounce could persist a mid-column
  offset, and the reader's page counter would twitch under the owner's finger.
- **Stop following locators for the whole session after the first selection.** The rule is the
  selection's, not a mode: it ends when the words do.

**Consequences.**

- **The library's 500 ms poll is the window.** A page turn made immediately after a selection is
  dismissed can arrive before the clear is reported, so that one turn is neither followed nor
  captured; the next report is. Turns are made by a tap that dismisses a live selection first
  (`R2BasicWebView.onTap` returns false while selecting), so the two are never one gesture.
- **The flicker is still there.** What changed is who caused what: the reader no longer reports a
  dragged offset as a page, and the handles no longer compete with a re-render. Gap 9 tracks the
  WebView itself.
- **Pinned by `mobile/test/reader.test.ts`**: a report while `selecting` writes nothing, remembers
  nothing and is not followed, and the same report after the clear is a capture again.

[40889650]: https://issues.chromium.org/issues/40889650
