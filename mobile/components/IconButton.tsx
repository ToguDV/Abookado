import type { JSX, ReactNode } from 'react'
import { Pressable, type StyleProp, type ViewStyle } from 'react-native'
import { useTheme } from '../theme'

export type IconButtonTone = 'default' | 'accent' | 'danger'

export type IconButtonProps = {
  /** The name a screen reader announces; the icon itself is decorative. */
  label: string
  icon: (props: { color: string; size: number }) => ReactNode
  onPress: () => void
  disabled?: boolean
  /** Toggles (a bookmark, a filter) paint the accent wash behind the glyph. */
  selected?: boolean
  tone?: IconButtonTone
  accessibilityHint?: string
  style?: StyleProp<ViewStyle>
}

/**
 * The icon-only control the reader chrome is built from, the phone counterpart
 * of the sheet's `IconButton`: a 48 dp touch target around a 20 dp glyph, with
 * the label carried by accessibility rather than by visible text. `selected`
 * is not colour alone — the wash, the accent glyph and `accessibilityState`
 * all say the same thing.
 */
export function IconButton({
  label,
  icon,
  onPress,
  disabled = false,
  selected = false,
  tone = 'default',
  accessibilityHint,
  style,
}: IconButtonProps): JSX.Element {
  const { colors, radius, space } = useTheme()
  const color =
    tone === 'danger'
      ? colors.danger
      : selected || tone === 'accent'
        ? colors.accent
        : colors.ink

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled, selected }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minWidth: space['5xl'],
          minHeight: space['5xl'],
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: radius.full,
          backgroundColor: selected ? colors.wash : 'transparent',
        },
        disabled && { opacity: 0.35 },
        pressed && !disabled && {
          opacity: 0.7,
          backgroundColor: selected ? colors.wash : colors.paper,
        },
        style,
      ]}
    >
      {icon({ color, size: space.xl })}
    </Pressable>
  )
}
