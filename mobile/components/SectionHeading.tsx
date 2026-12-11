import type { JSX, ReactNode } from 'react'
import { Text, View, type StyleProp, type ViewStyle } from 'react-native'
import { fonts } from '../theme/fonts'
import { tracking, useTheme } from '../theme'

export type SectionHeadingProps = {
  title: string
  /** A mono small-caps label above the title; omit when the title is enough. */
  eyebrow?: string
  /** The right-hand slot: a count, a badge, a quiet action. */
  trailing?: ReactNode
  style?: StyleProp<ViewStyle>
}

/**
 * The heading that starts a band of content — Continue reading, the grid, a
 * settings section. The title is a real heading for a screen reader, not
 * merely large text.
 */
export function SectionHeading({
  title,
  eyebrow,
  trailing,
  style,
}: SectionHeadingProps): JSX.Element {
  const { colors, type, space } = useTheme()

  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'flex-end',
          justifyContent: 'space-between',
          gap: space.md,
        },
        style,
      ]}
    >
      <View style={{ flexShrink: 1, gap: space.xs }}>
        {eyebrow === undefined ? null : (
          <Text
            style={{
              color: colors['ink-muted'],
              fontFamily: fonts.body,
              fontSize: type.eyebrow.fontSize,
              lineHeight: type.eyebrow.lineHeight,
              letterSpacing: tracking.eyebrow * type.eyebrow.fontSize,
              textTransform: 'uppercase',
            }}
          >
            {eyebrow}
          </Text>
        )}
        <Text
          accessibilityRole="header"
          style={{
            color: colors.ink,
            fontFamily: fonts.display,
            fontSize: type.subtitle.fontSize,
            lineHeight: type.subtitle.lineHeight,
            letterSpacing: tracking.snug * type.subtitle.fontSize,
          }}
        >
          {title}
        </Text>
      </View>
      {trailing}
    </View>
  )
}
