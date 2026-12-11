import type { JSX, ReactNode } from 'react'
import { Text, View } from 'react-native'
import { fonts } from '../theme/fonts'
import { borderWidth, useTheme } from '../theme'

export type EmptyStateProps = {
  title: string
  description?: string
  /** The one action that leaves the state, usually Clear filters or Retry. */
  action?: ReactNode
  compact?: boolean
}

/**
 * A shelf with nothing on it, drawn as the sheet's dashed roundel with a book
 * mark inside: two Views, no image.
 *
 * The title is a heading; the description is the sentence that says what to do
 * next, so the state is never just an absence.
 */
export function EmptyState({
  title,
  description,
  action,
  compact = false,
}: EmptyStateProps): JSX.Element {
  const { colors, type, radius, space } = useTheme()

  return (
    <View
      style={{
        alignItems: 'center',
        gap: compact ? space.md : space.lg,
        paddingVertical: compact ? space.xl : space['3xl'],
        paddingHorizontal: space.lg,
      }}
    >
      <View
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={{
          width: compact ? space['5xl'] : space['6xl'],
          height: compact ? space['5xl'] : space['6xl'],
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: radius.full,
          borderWidth: borderWidth.thin,
          borderStyle: 'dashed',
          borderColor: colors.line,
        }}
      >
        <View
          style={{
            width: space.xl,
            height: space['2xl'],
            borderRadius: radius.sm,
            borderWidth: borderWidth.thin,
            borderColor: colors.accent,
          }}
        >
          <View
            style={{
              position: 'absolute',
              top: 0,
              bottom: 0,
              left: space.sm,
              width: borderWidth.thin,
              backgroundColor: colors.accent,
              opacity: 0.6,
            }}
          />
        </View>
      </View>

      <View style={{ alignItems: 'center', gap: space.xs }}>
        <Text
          accessibilityRole="header"
          style={{
            color: colors.ink,
            fontFamily: fonts.display,
            fontSize: type.title.fontSize,
            lineHeight: type.title.lineHeight,
            textAlign: 'center',
          }}
        >
          {title}
        </Text>
        {description === undefined ? null : (
          <Text
            style={{
              color: colors['ink-muted'],
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
              textAlign: 'center',
            }}
          >
            {description}
          </Text>
        )}
      </View>

      {action}
    </View>
  )
}
