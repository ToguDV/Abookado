import type { JSX } from 'react'
import { Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { borderWidth, tracking, useTheme } from '../theme'
import { fonts } from '../theme/fonts'

export type BadgeVariant = 'neutral' | 'accent' | 'format'

export type BadgeProps = {
  children: string
  variant?: BadgeVariant
  style?: StyleProp<ViewStyle>
}

/**
 * One line, always: a badge is a marker, not a paragraph. The label is upper
 * case with the sheet's cap tracking, and every tone pairs a fill with an ink
 * that passes contrast in both themes.
 *
 * `format` is the file-badge shape (EPUB / PDF / AZW3): a squared pill on the
 * wash, so it reads as a property of the file rather than a filter.
 */
export function Badge({ children, variant = 'neutral', style }: BadgeProps): JSX.Element {
  const { colors, type, radius, space } = useTheme()

  const tone: ViewStyle =
    variant === 'accent'
      ? { backgroundColor: colors.accent, borderColor: colors.accent }
      : variant === 'format'
        ? { backgroundColor: colors.wash, borderColor: colors.line }
        : { backgroundColor: colors.shell, borderColor: colors.line }

  const ink =
    variant === 'accent'
      ? colors['on-accent']
      : variant === 'format'
        ? colors.accent
        : colors['ink-soft']

  return (
    <View
      style={[
        {
          alignSelf: 'flex-start',
          maxWidth: '100%',
          paddingHorizontal: space.sm,
          paddingVertical: space.xs,
          borderRadius: variant === 'format' ? radius.sm : radius.full,
          borderWidth: borderWidth.thin,
        },
        tone,
        style,
      ]}
    >
      <Text
        numberOfLines={1}
        style={{
          flexShrink: 1,
          color: ink,
          fontFamily: fonts.body,
          fontSize: type.caption.fontSize,
          lineHeight: type.caption.lineHeight,
          letterSpacing: tracking.wider * type.caption.fontSize,
          textTransform: 'uppercase',
        }}
      >
        {children}
      </Text>
    </View>
  )
}
