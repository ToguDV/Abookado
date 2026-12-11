import { Platform } from 'react-native'

/**
 * The families the Android client paints with.
 *
 * The sheet sets titles in Fraunces, body copy in Inter and labels in the
 * platform mono. Neither Fraunces nor Inter travels in the APK yet, so this is
 * the declared substitution — not an invented family:
 *
 * - `display` is the platform serif, the closest match to Fraunces' old-style
 *   proportions. Android ships it as the generic `serif` family.
 * - `body` stays `undefined` on purpose: React Native then uses the system
 *   sans, which is the Inter stand-in on a phone.
 *
 * When the font files are added, only this object changes: every screen and
 * component reads `fonts.display` rather than a family name.
 */
export const display = Platform.select({ android: 'serif', default: 'serif' })
export const body = undefined

export const fonts = {
  display,
  body,
} as const
