# ADR-0093 — A patched page pins itself while a selection is dragged

**Status** Accepted · 2026-12-13 · completes ADR-0091's gap 9

**Context.** ADR-0091 shipped the app's half of the blink: a locator reported while the owner holds
words is neither followed nor captured, so the reader no longer repaints its chrome under the drag
and a mid-column offset can no longer be dated as the newest position (0.9.1). On the device the
owner reported the blink **improved but still there** — which is the answer the ADR already
predicted, and it makes the remaining half the engine's: the Android WebView scrolling its own
viewport while a selection handle is dragged, on a resource paginated as a strip of CSS columns
(readium#325, #746, #765; Chromium [40889650]).

ADR-0091 rejected patching `react-native-readium` as a *first* move, for two reasons: the symptom
could not be reproduced on demand, and the guard would have to be installed into every resource with
no injection point. The first reason is gone — a device says the blink outlived the app's half — so
the second is a design problem rather than a reason to wait.

**Decision.**

- **One patch, the route this repository already named.** `patch-package` is a devDependency of
  `mobile/` with a `postinstall`, and `mobile/patches/react-native-readium+5.3.0.patch` edits one
  file: `EpubReaderFragment.kt`. No new classes, nothing reflected on, so the R8 keeps ADR-0067
  depends on are untouched.
- **The guard is evaluated once per resource, driven by the navigator's own flow.** The published
  API has no "a resource loaded" callback and `R2BasicWebView` is an `internal` class in a Maven
  artifact, but `EpubNavigatorFragment.currentLocator` is a `StateFlow` and `evaluateJavascript`
  awaits the page. The collector deduplicates by `locator.href`, so page-position updates inside a
  resource do not enqueue repeated injections. The script remains idempotent on its own `window`
  flag, which also covers a repeated install after a view recreation.
- **The anti-flicker guard is fail-open.** Script evaluation and collection errors are logged rather
  than allowed to escape the fragment's lifecycle coroutine; cancellation is still rethrown so a
  destroyed view stops its collector normally. If injection fails, the book remains readable and
  only the optional page pin is absent.
- **The page pins its own offset, not the reader.** While a selection is open and moving — a drag
  reports `selectionchange` on every caret move — the script puts `scrollingElement.scrollLeft`
  back on the column it came from, in the same frame the web view moved it. It starts from the
  **nearest column** rather than the live offset, because the long-press that opens a selection can
  nudge the offset before the first event arrives.
- **The pin expires.** Two seconds after the last `selectionchange` it stops, so a page the app
  turns while a selection is still open (a TOC jump, a bookmark) is never held back; a book in
  scroll mode, or a resource with a single column, is never pinned at all.
- **The script's only home is the patched Kotlin, and the suite reads it there.**
  `mobile/test/selection-guard.test.ts` extracts the constant from the patched source and drives it
  in a fake page — pinning, the expiry, the scroll-mode bail, the idempotent second install. It also
  checks the Kotlin collector's per-resource deduplication and failure-isolated boundary. A copy of
  the rule in the test would pass while the shipped script did something else.

**Rejected.**

- **A Nitro prop for "page scripts".** Adding a prop means regenerating the Nitrogen bindings and
  rebuilding the view spec in a dependency, for a value that never changes at runtime.
- **Pinning from the Java side.** `R2EpubPageFragment` is internal and recycled by the pager, so the
  view would have to be found by walking the tree on every page; and a `View`-level listener hears
  the scroll after the compositor has already committed the frame that shows it.
- **Keep `scroll: false` but disable selection.** The menu is the feature (ADR-0088 is about its
  lifetime); a book you cannot annotate is a worse trade than a handle that stops at the page edge.
- **Vendor or fork Readium.** 3.4.0 fixes nothing here, and re-vendoring a navigator to add one
  listener is a standing merge cost for a workaround that will be deleted when Chromium fixes it.

**Consequences.**

- **A handle no longer drags the caret into the next column.** The selection stops at the page edge
  — where Readium's own snap on selection end already left it, so this makes an existing limit
  predictable instead of painting it.
- **The fix is unverifiable on this machine.** Software-rendered emulators cannot witness a 1–2
  frame drop-out (ADR-0091's measurement), so the check is the owner's phone, and the signed APK is
  built by `release.yml` on the tag.
- **A built `node_modules` pollutes the patch.** Gradle leaves 5–6 GB in
  `react-native-readium/android/{build,.cxx}`; regenerating the patch with them present produced a
  2.5 MB diff of build output. `mobile/patches/README.md` says to delete both first, and the
  committed patch is one file and 8 KB.
- **The suite fails loudly on an unpatched checkout**, because the guard's test cannot find the
  constant — a `postinstall` that did not run is a red build, not a silent regression.
