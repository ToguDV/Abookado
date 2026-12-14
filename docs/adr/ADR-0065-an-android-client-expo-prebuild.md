# ADR-0065 — An Android client: Expo prebuild, the native Readium engine, a token per device

**Status** Superseded by ADR-0095 · 2026-12-11

**Context.** Offline reading needed a home that is not a browser cache (ADR-0064). The phone
also needs what the web reader cannot give it: a native text-selection surface with real
annotations on Android, a PDF renderer that needs no 3.7 MB of JavaScript, and storage that
survives the OS evicting caches — the Android contract, not the PWA one. Options were a
wrapper around the web client, a bare React Native app, or a managed one. The server meanwhile
had exactly one credential: the sliding `httpOnly` session cookie, which a native client has
no cookie jar to keep and no reason to share with its browser.

**Decision.**

- **`mobile/` is Expo SDK 58.1.2 + React Native 0.88.2, prebuild, no EAS.** `expo prebuild`
  generates `mobile/android/` (gitignored, rebuilt by CI's `mobile` job and locally by
  `npm --prefix mobile run prebuild`); nothing hand-edited lives in the generated tree. What
  must survive prebuild lives in `mobile/app.config.js` — the root-version-derived
  `versionCode` and a local `withAppBuildGradle` mod enabling core-library desugaring, because
  the installed `expo-build-properties` 58.0.12 schema has no `enableCoreLibraryDesugaring`
  flag and Readium 3.3.0's AAR metadata refuses to build without it — or in `mobile/app.json`.
- **The engine is Readium, natively:** `react-native-readium` 5.3.0 (Readium Kotlin 3.3.0 +
  pdfium, Nitro modules; JitPack; compileSdk 37, targetSdk 36, minSdk 24, Kotlin 2.3.20).
  EPUB selection is native, highlights are Readium decorations, and a PDF renders through
  pdfium. Rejected: wrapping the foliate web reader (a WebView shell inherits the PWA's
  problems and gains none of the native selection), and EAS (a hosted build service for a
  one-person CI that already runs Gradle).
- **One bearer token per device.** `POST /api/auth/device` verifies the owner's
  username/password (throttled like login) and mints an `ldt_` token; only its SHA-256 is
  stored (`device_token`, migration 14), exactly as for the session cookie. The phone keeps
  the token in the platform secure store — never the password. The token's life is **fixed**
  at mint (`DEVICE_TOKEN_DAYS`, 90 days, no sliding): a lost phone stops working at expiry
  and can be revoked meanwhile (`GET`/`DELETE /api/auth/devices[/:id]`); rotating the
  credential revokes every token (`upsertOwner`).
- **The guard reads bearer first, and alone.** An `Authorization` header carrying anything
  other than a live device token is a `401`; it never degrades to the cookie beside it. Only
  a request with no `Authorization` header at all reaches the cookie, so the web session is
  untouched and a native client with a stale token is told to sign in again.
- **Offline is SQLite + files** (`mobile/lib/offline/`): `library.db` holds the catalogue
  (newest 1000), positions, annotations and the three queues; saved bytes live in the
  document directory, unsaved opens in the cache directory. Flush order and verdicts are
  ADR-0040's, replayed on reconnect, foreground and a 30 s timer. **Sign out** keeps the
  store; **Change server** resets it, because the rows belong to the server that minted them.
- **The visual system is generated, not forked:** `scripts/make-mobile-tokens.mjs` writes
  `mobile/theme/tokens.ts` from `palette.json`, `src/index.css` and `tailwind.config.js`;
  screens are pure `StyleSheet` under `useTheme` (no NativeWind), the display face is the
  system serif, and `check-tokens.mjs` scans `mobile/` with the same rules.

**Consequences.**

- Measured on an Android 35 emulator end to end: setup → sign-in (token) → shelf → EPUB →
  page turn → progress on the server → selection → a Moss highlight painted and synced → PDF
  through pdfium → dark mode. The suites that prove the rest: 152 server tests, 31 browser
  smoke tests, 58 Electron tests, 43 mobile tests, four typechecks, token guard, `expo-doctor`
  20/20, and CI's prebuild + `assembleDebug`.
- Two engines now read one book (ADR-0066), and the Android PDF navigator's limits (read-only)
  and AZW3's absence (gaps 5 and 7) are the price of the native surface.
- The token is a second credential to reason about — deliberately: fixed, hashed, revocable,
  and dead the moment the password rotates. `last_used_at` moves at most hourly so the lookup
  stays a read on a 1-core box.
- `mobile/android/` being generated is a standing temptation to patch Gradle by hand; the
  desugaring mod in `app.config.js` and the signing transform in `scripts/android/sign.mjs`
  exist so nobody has to.
