# Native build fixes

No patch-package patches live here: nothing in `node_modules` needed one.
The two blockers found while getting `expo prebuild` + `gradlew assembleDebug`
green were configuration, not library bugs, and both are fixed persistently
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

If a future library genuinely needs a `node_modules` change, add
`patch-package` as a devDependency with a `postinstall` in
`mobile/package.json` and commit the generated diff here — never edit
`node_modules` by hand.
