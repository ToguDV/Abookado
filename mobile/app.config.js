/*
 * Dynamic Expo config on top of the static base in app.json.
 *
 * The release version lives once in the repo-root package.json, so the
 * Android app can never drift from the server it talks to: versionCode is
 * derived from it as major*10000 + minor*100 + patch (0.3.2 -> 302).
 */
const { withAppBuildGradle } = require('expo/config-plugins')
const { version } = require('../package.json')

/*
 * Core library desugaring, declared in app.json but not honoured there:
 * the installed expo-build-properties (58.0.12) schema has no
 * `enableCoreLibraryDesugaring` field, so prebuild silently drops it, and
 * Readium 3.3.0's AAR metadata (`checkDebugAarMetadata`) then refuses to
 * build. This local mod is the persistent equivalent of that flag — it
 * lives here, not in a generated android/ file, so `prebuild --clean`
 * keeps it. See patches/README.md.
 */
function withCoreLibraryDesugaring(config) {
  return withAppBuildGradle(config, (cfg) => {
    let contents = cfg.modResults.contents
    if (!contents.includes('coreLibraryDesugaringEnabled')) {
      contents = contents.replace(
        /^android\s\{/m,
        (match) =>
          `${match}\n    compileOptions {\n        coreLibraryDesugaringEnabled true\n        sourceCompatibility JavaVersion.VERSION_17\n        targetCompatibility JavaVersion.VERSION_17\n    }`,
      )
    }
    if (!contents.includes('desugar_jdk_libs')) {
      contents +=
        "\ndependencies {\n    coreLibraryDesugaring 'com.android.tools:desugar_jdk_libs:2.1.5'\n}\n"
    }
    cfg.modResults.contents = contents
    return cfg
  })
}

function versionCodeFor(value) {
  const parts = String(value || '0.0.0').split('.').map((part) => {
    const parsed = Number.parseInt(part, 10)
    return Number.isFinite(parsed) ? parsed : 0
  })
  const [major = 0, minor = 0, patch = 0] = parts
  return major * 10000 + minor * 100 + patch
}

module.exports = ({ config } = {}) => {
  // Expo hands a function config the static expo object from app.json;
  // accept the wrapped { expo } shape too, so the file works standalone.
  const expo = config && config.expo ? config.expo : config || {}
  return {
    ...expo,
    // The static plugins from app.json, plus the local desugaring mod.
    plugins: [...(expo.plugins || []), withCoreLibraryDesugaring],
    version,
    android: {
      ...(expo.android || {}),
      versionCode: versionCodeFor(version),
    },
  }
}
