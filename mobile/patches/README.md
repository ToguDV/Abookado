# Native fixes: config plugins and one patched library

Two kinds of change live here.

## `react-native-readium+5.3.0.patch` — the selection-scroll guard

The only `node_modules` patch. A paginated reflowable resource is a strip of CSS columns and the
web view's own scroll offset *is* the page, so the Android WebView scrolling that offset while a
selection handle is dragged paints the strip between two columns for a frame or two — the blink
(ADR-0093; readium#325, #746, #765, Chromium 40889650). Readium's own mitigation only stops the app
being *told* about the scroll, and the library exposes no way to install a script into a resource,
so `EpubReaderFragment` evaluates one guard into each EPUB resource observed through
`currentLocator`. The collector deduplicates by resource href, so page-position updates inside the
same chapter do not enqueue repeated injections. A failed injection is logged and left fail-open:
it must never prevent a book from opening. The page pins its own offset while a selection is open
and moving, and the pin expires two seconds after the last `selectionchange` so a page the reader
turns is never held back.

The script is a Kotlin raw string in the patched file, which is the only place it can live;
`mobile/test/selection-guard.test.ts` reads that constant out of the patched source and drives it in
a fake page, so the suite is on the text that ships — a copy in the test would pass while the
script did something else.

The patch is applied on every `npm install` by `postinstall`, and a checkout that skipped it fails
the mobile suite with the reason named, because the guard's own test cannot find the constant.

### Editing it

`postinstall` runs `patch-package`, so the workflow is the library's own:

```bash
cd mobile
npm ci                     # installs, then applies patches/
# edit node_modules/react-native-readium/... (never commit that directory)
npx patch-package react-native-readium --patch-dir patches
npm test                   # the guard's suite reads the patched source
```

A `node_modules` tree that has been built once carries `android/build` and `android/.cxx` (5–6 GB of
Gradle output); delete both before regenerating the patch, or `patch-package` diffs the build
output into a 2.5 MB patch. `npm run prebuild` regenerates them; they are not part of the package.

## The generated Android project still needs two config fixes

No patch for these: both are configuration, not library bugs, and both are fixed persistently
outside the generated `android/` tree:

1. **Core library desugaring (Readium 3.3.0 AARs).** `app.json` declares
   `enableCoreLibraryDesugaring: true` under `expo-build-properties`, but the
   installed plugin (58.0.12) has no such field in its schema and silently
   drops it; `:app:checkDebugAarMetadata` then fails for every
   `org.readium.kotlin-toolkit:*` AAR. `mobile/app.config.js` therefore
   carries a local config plugin (`withCoreLibraryDesugaring`, via
   `expo/config-plugins`' `withAppBuildGradle`) that enables
   `coreLibraryDesugaringEnabled` and adds
   `com.android.tools:desugar_jdk_libs:2.1.5` on every prebuild.
2. **compileSdk 37.** Expo 58's own modules are compiled against Android 37,
   so `compileSdkVersion: 36` fails AAR metadata checks. `app.json` sets
   `compileSdkVersion: 37` and keeps `targetSdkVersion: 36`.

A third fix that must survive prebuild belongs in `app.config.js` too, never in the generated tree.
