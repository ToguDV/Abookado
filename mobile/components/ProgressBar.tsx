import type { JSX } from 'react'
import { View, type StyleProp, type ViewStyle } from 'react-native'
import { useTheme } from '../theme'

export type ProgressBarProps = {
  /** 0–1; anything outside the range is clamped, never painted. */
  value: number
  /** The sentence a screen reader hears, e.g. "42% read". */
  label?: string
  style?: StyleProp<ViewStyle>
}

/**
 * The reading position, as a flat plane: the track is the theme's line and the
 * fill its accent, so the bar keeps its contrast in both modes.
 *
 * The fill is a percentage width, the one measured number React Native takes
 * without a layout pass.
 */
export function ProgressBar({ value, label, style }: ProgressBarProps): JSX.Element {
  const { colors, radius, space } = useTheme()
  const clamped = Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0
  const percent = Math.round(clamped * 100)

  return (
    <View
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={[
        {
          height: space.xs,
          width: '100%',
          overflow: 'hidden',
          borderRadius: radius.full,
          backgroundColor: colors.line,
        },
        style,
      ]}
    >
      <View
        style={{
          height: '100%',
          width: `${percent}%`,
          borderRadius: radius.full,
          backgroundColor: colors.accent,
        }}
      />
    </View>
  )
}
