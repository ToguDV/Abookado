import { useEffect, useRef, useState, type JSX } from 'react'
import {
  Keyboard,
  Pressable,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { borderWidth, useTheme } from '../theme'

/** Eight words a second: the time a thumb takes to pause between two words. */
const DEBOUNCE_MS = 250

export type SearchFieldProps = {
  /** The value the screen is searching for; may change from a Clear action. */
  value: string
  /** Called after the typing has settled, not on every keystroke. */
  onChange: (value: string) => void
  placeholder: string
  accessibilityLabel?: string
  /**
   * Bumped by a Clear filters action. A reset that leaves the search already
   * empty cannot be seen in `value`; this is the signal that clears the text a
   * debounce has not emitted yet.
   */
  resetKey?: number
  style?: StyleProp<ViewStyle>
}

/**
 * The search field: a magnifier drawn out of two Views (no icon package in the
 * bundle), a system-sans input and a 48 dp Clear button.
 *
 * Typing is local for `DEBOUNCE_MS` and then handed up once. The request id in
 * the shelf guards against out-of-order answers; this debounce guards against
 * asking at all. A `value` changed from outside — Clear, or a reset — wins over
 * the local buffer.
 */
export function SearchField({
  value,
  onChange,
  placeholder,
  accessibilityLabel,
  resetKey,
  style,
}: SearchFieldProps): JSX.Element {
  const { colors, type, radius, space } = useTheme()
  const [focused, setFocused] = useState(false)
  const [text, setText] = useState(value)
  const emitted = useRef(value)
  const lastReset = useRef(resetKey)

  useEffect(() => {
    if (resetKey === undefined || resetKey === lastReset.current) return
    lastReset.current = resetKey
    emitted.current = ''
    setText('')
  }, [resetKey])

  useEffect(() => {
    if (value !== emitted.current) {
      emitted.current = value
      setText(value)
    }
  }, [value])

  useEffect(() => {
    if (text === emitted.current) return
    const timer = setTimeout(() => {
      emitted.current = text
      onChange(text)
    }, DEBOUNCE_MS)

    return () => clearTimeout(timer)
  }, [text, onChange])

  return (
    <View
      style={[
        {
          minHeight: space['5xl'],
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.sm,
          paddingLeft: space.md,
          paddingRight: space.xs,
          backgroundColor: colors.paper,
          borderWidth: borderWidth.thin,
          borderColor: focused ? colors.accent : colors.line,
          borderRadius: radius.full,
        },
        style,
      ]}
    >
      <View
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={{ width: space.xl, height: space.xl }}
      >
        <View
          style={{
            width: space.md,
            height: space.md,
            borderRadius: radius.full,
            borderWidth: borderWidth.thick,
            borderColor: colors.accent,
          }}
        />
        <View
          style={{
            position: 'absolute',
            left: space.md,
            top: space.md,
            width: borderWidth.thick,
            height: space.sm,
            backgroundColor: colors.accent,
            transform: [{ rotate: '45deg' }],
          }}
        />
      </View>

      <TextInput
        value={text}
        onChangeText={setText}
        placeholder={placeholder}
        placeholderTextColor={colors['ink-muted']}
        accessibilityLabel={accessibilityLabel ?? placeholder}
        accessibilityRole="search"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onSubmitEditing={Keyboard.dismiss}
        style={{
          flex: 1,
          minHeight: space['5xl'],
          paddingVertical: space.sm,
          textAlignVertical: 'center',
          color: colors.ink,
          fontSize: type.lead.fontSize,
          lineHeight: type.lead.lineHeight,
        }}
      />

      {text === '' ? null : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear search"
          onPress={() => {
            setText('')
            emitted.current = ''
            onChange('')
          }}
          style={({ pressed }) => [
            {
              width: space['5xl'],
              height: space['5xl'],
              alignItems: 'center',
              justifyContent: 'center',
              borderRadius: radius.full,
              backgroundColor: pressed ? colors.wash : undefined,
            },
          ]}
        >
          <Text
            style={{
              color: colors['ink-soft'],
              fontSize: type.title.fontSize,
              lineHeight: type.title.lineHeight,
            }}
          >
            {'\u00D7'}
          </Text>
        </Pressable>
      )}
    </View>
  )
}
