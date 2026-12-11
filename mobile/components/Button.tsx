import type { JSX } from 'react'
import {
  ActivityIndicator,
  Pressable,
  Text,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { borderWidth, useTheme } from '../theme'
import { fonts } from '../theme/fonts'

export type ButtonVariant = 'primary' | 'secondary' | 'danger'

export type ButtonProps = {
  label: string
  onPress: () => void
  variant?: ButtonVariant
  /** Renders a spinner, blocks the press and announces the busy state. */
  pending?: boolean
  disabled?: boolean
  /** A name that contains the visible label when one screen repeats a control. */
  accessibilityLabel?: string
  accessibilityHint?: string
  style?: StyleProp<ViewStyle>
}

/**
 * The control every screen uses for its one action or its quiet alternative.
 *
 * The web Button is a pill; this one is too. Its height is set by
 * `minHeight: space['5xl']` (48 dp) rather than by padding, because a touch
 * target is a size, not a suggestion. `pending` is a state, not a second label:
 * the screen reader still hears the action it is waiting for.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  pending = false,
  disabled = false,
  accessibilityLabel,
  accessibilityHint,
  style,
}: ButtonProps): JSX.Element {
  const { colors, type, radius, space } = useTheme()
  const inactive = disabled || pending

  const tone: ViewStyle =
    variant === 'primary'
      ? { backgroundColor: colors.accent, borderColor: colors.accent }
      : variant === 'danger'
        ? { backgroundColor: colors.danger, borderColor: colors.danger }
        : { backgroundColor: colors.paper, borderColor: colors.line }

  const ink =
    variant === 'primary'
      ? colors['on-accent']
      : variant === 'danger'
        ? colors.paper
        : colors.ink

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: inactive, busy: pending }}
      disabled={inactive}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: space['5xl'],
          paddingHorizontal: space.lg,
          paddingVertical: space.sm,
          borderRadius: radius.full,
          borderWidth: borderWidth.thin,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: space.sm,
        },
        tone,
        inactive && { opacity: 0.5 },
        pressed && !inactive && { opacity: 0.8 },
        style,
      ]}
    >
      {pending ? <ActivityIndicator color={ink} size="small" /> : null}
      <Text
        style={{
          color: ink,
          fontFamily: fonts.body,
          fontSize: type.body.fontSize,
          lineHeight: type.body.lineHeight,
          textAlign: 'center',
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}
