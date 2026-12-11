import type { JSX } from 'react'
import { Text, View } from 'react-native'
import { fonts } from '../theme/fonts'
import { useTheme } from '../theme'
import { Button } from './Button'

export type ErrorStateProps = {
  /** One sentence the API layer wrote; it is shown verbatim. */
  message: string
  onRetry: () => void
  title?: string
  retryLabel?: string
}

/**
 * A request that failed, with the one thing the owner can do about it.
 *
 * The message is an alert, not a paragraph: on Android it is announced when it
 * appears. Retry is a real 48 dp Button so it is reachable with TalkBack and a
 * thumb alike.
 */
export function ErrorState({
  message,
  onRetry,
  title = 'Something went wrong',
  retryLabel = 'Retry',
}: ErrorStateProps): JSX.Element {
  const { colors, type, space } = useTheme()

  return (
    <View
      style={{
        alignItems: 'center',
        gap: space.md,
        paddingVertical: space['3xl'],
        paddingHorizontal: space.lg,
      }}
    >
      <Text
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
      <Text
        accessibilityRole="alert"
        style={{
          color: colors.danger,
          fontFamily: fonts.body,
          fontSize: type.meta.fontSize,
          lineHeight: type.meta.lineHeight,
          textAlign: 'center',
        }}
      >
        {message}
      </Text>
      <Button label={retryLabel} variant="secondary" onPress={onRetry} />
    </View>
  )
}
