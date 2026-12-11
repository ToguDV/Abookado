/*
 * The theme the Android client paints with.
 *
 * It follows the phone's own colour scheme (`useColorScheme`) with no in-app
 * switch: the system setting is the one the owner already made. Every colour,
 * type step, space, radius and border width comes from `./tokens`, which
 * `scripts/make-mobile-tokens.mjs` generates from the sheet — a screen carries
 * no literal colour or size.
 */
import { createContext, createElement, useContext, useMemo, type JSX, type ReactNode } from 'react'
import { useColorScheme } from 'react-native'
import {
  colors,
  radius,
  space,
  type as typeScale,
  type ThemeColors,
  type ThemeMode,
} from './tokens'

export type Theme = {
  mode: ThemeMode
  colors: ThemeColors
  type: typeof typeScale
  space: typeof space
  radius: typeof radius
}

const ThemeContext = createContext<Theme | null>(null)

export function ThemeProvider({ children }: { children: ReactNode }): JSX.Element {
  /* `null` is "no preference yet": light is the sheet's default, not a guess */
  const scheme = useColorScheme()
  const mode: ThemeMode = scheme === 'dark' ? 'dark' : 'light'

  const value = useMemo<Theme>(
    () => ({ mode, colors: colors[mode], type: typeScale, space, radius }),
    [mode],
  )

  return createElement(ThemeContext.Provider, { value }, children)
}

export function useTheme(): Theme {
  const theme = useContext(ThemeContext)
  if (!theme) throw new Error('useTheme must be used inside <ThemeProvider>')
  return theme
}

/* the rest of the generated scale, for the few places that need it directly */
export { borderWidth, brand, duration, objects, tracking, z } from './tokens'
export type { ColorToken, SpaceToken, ThemeColors, ThemeMode, TypeToken } from './tokens'
