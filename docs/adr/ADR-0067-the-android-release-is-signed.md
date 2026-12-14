# ADR-0067 — The Android release is signed in CI and publishes APK and AAB

**Status** Superseded by ADR-0095 · 2026-12-11

**Context.** A release is a `v*.*.*` tag (ADR-0054), and since ADR-0056 that tag also packages
macOS and Windows. Android adds a constraint none of those have: the signing key is the app's
identity forever — an APK installed today can only be updated by a build signed with the same
key — and the release build is a different animal from debug. Measured: the first signed
release crashed the moment the reader opened, `NoSuchMethodException` in
`ReaderViewModel(Publication, Locator)` instantiated by reflection, because R8 strips classes
nothing references statically. Debug never reproduced it; CI's PR job builds only
`assembleDebug`.

**Decision.**

- **The keystore lives outside the repo** (`~/.config/abookado`, alias `abookado`) with a
  local backup. CI receives it as the secrets `ANDROID_KEYSTORE_BASE64`,
  `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` and `ANDROID_KEY_PASSWORD`;
  `scripts/android/release.mjs` decodes it into the runner's temp dir (mode `0600`, never the
  workspace, so it can never be committed or uploaded) and refuses to continue if the
  generated project is missing — no unsigned fallback.
- **Signing is injected, not committed.** `scripts/android/sign.mjs` rewrites the generated
  `build.gradle` (prebuild output, regenerated every run) to point its `release` build type
  at an env-fed `signingConfigs.release`, failing loudly if the expected blocks are absent
  rather than shipping debug-signed or unsigned. `npm run android:release` is the whole flow:
  prebuild → sign → `assembleRelease` + `bundleRelease` → `Library-<version>-android.apk` and
  `.aab` in `dist-packages/`.
- **Versioning is derived, never typed twice.** `versionName` is the root `package.json`
  version; `mobile/app.config.js` derives `versionCode` as
  `major*10000 + minor*100 + patch` (0.3.2 → 302). `release.yml`'s `android` job (JDK 17,
  the runner's preinstalled Android SDK, `npm ci` at root and in `mobile/`) repeats the
  tag-vs-`package.json` guard on its own leg, and `publish` now needs `[package, android]`:
  one `SHA256SUMS` covers the desktop installers and both Android artifacts (~117 MiB APK,
  ~77 MiB AAB at 0.3.2, signed `CN=Abookado` — verified with `apksigner`).
- **The R8 keeps stay.** `mobile/app.json` carries `-keep class com.reactnativereadium.**
  { *; }` and `-keep class org.readium.** { *; }` as `extraProguardRules`. Removing them
  reopens the reader crash above; they come out only when a signed release build has been
  opened in the reader without them.

**Consequences.**

- Losing the keystore or its passwords strands every installed APK: no successor can be
  signed, so the installed app cannot be updated in place. The backup is a manual-list item
  in `BACKLOG.md`, not a build setting — the same shape as the unsigned desktop installers
  (ADR-0056), except here the key already exists and is irreplaceable.
- PR CI proves the app links (`assembleDebug`, `ci.yml`'s `mobile` job); only the tag proves
  it signs and survives R8. That asymmetry is why the definition of done in `AGENTS.md`
  requires a signed release build, actually opened, for signing/ProGuard/native-reader
  changes.
- Re-running a release replaces its assets (`--clobber`), Android's included; a re-signed
  re-upload of the same version would still need the same key, which is the point.
