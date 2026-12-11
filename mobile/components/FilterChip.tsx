import type { JSX } from 'react'
import { Pressable, Text, type StyleProp, type ViewStyle } from 'react-native'
import { borderWidth, tracking, useTheme } from '../theme'
import { fonts } from '../theme/fonts'

export type FilterChipProps = {
  label: string
  selected: boolean
  onPress: () => void
  style?: StyleProp<ViewStyle>
}

/**
 * A filter the owner presses: the format row, the genre row and the
 * Added/Reading pair all use it. Selection is carried by three things at once —
 * `accessibilityState.selected`, the accent fill and the on-accent ink — so it
 * is never a faint tint away from being missed.
 *
 * 48 dp tall and full-round, like every control on the screen.
 */
export function FilterChip({ label, selected, onPress, style }: FilterChipProps): JSX.Element {
  const { colors, type, radius, space } = useTheme()

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: space['5xl'],
          paddingHorizontal: space.lg,
          paddingVertical: space.sm,
          justifyContent: 'center',
          borderRadius: radius.full,
          borderWidth: borderWidth.thin,
          backgroundColor: selected ? colors.accent : colors.paper,
          borderColor: selected ? colors.accent : colors.line,
        },
        pressed && { opacity: 0.8 },
        style,
      ]}
    >
      <Text
        numberOfLines={1}
        style={{
          color: selected ? colors['on-accent'] : colors['ink-soft'],
          fontFamily: fonts.body,
          fontSize: type.meta.fontSize,
          lineHeight: type.meta.lineHeight,
          letterSpacing: tracking.wider * type.meta.fontSize,
          textTransform: 'uppercase',
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}
