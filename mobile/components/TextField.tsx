import { useState, type JSX } from 'react'
import {
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native'
import { borderWidth, tracking, useTheme } from '../theme'
import { fonts } from '../theme/fonts'

export type TextFieldProps = {
  label: string
  value: string
  onChangeText: (value: string) => void
  placeholder?: string
  hint?: string
  /** A sentence the field is refusing, announced as an alert. */
  error?: string | null
  secureTextEntry?: boolean
  keyboardType?: TextInputProps['keyboardType']
  autoComplete?: TextInputProps['autoComplete']
  textContentType?: TextInputProps['textContentType']
  onSubmitEditing?: () => void
  returnKeyType?: TextInputProps['returnKeyType']
  editable?: boolean
  style?: StyleProp<ViewStyle>
}

/**
 * A labelled input with a visible focus.
 *
 * The focus ring is the web sheet's `:focus-visible` translated literally: the
 * border goes to `accent` while the field is the one the keyboard is in. The
 * label is a real `Text`, not a placeholder, so it does not vanish the moment
 * somebody types.
 */
export function TextField({
  label,
  value,
  onChangeText,
  placeholder,
  hint,
  error = null,
  secureTextEntry = false,
  keyboardType,
  autoComplete,
  textContentType,
  onSubmitEditing,
  returnKeyType,
  editable = true,
  style,
}: TextFieldProps): JSX.Element {
  const { colors, type, radius, space } = useTheme()
  const [focused, setFocused] = useState(false)

  return (
    <View style={[{ gap: space.sm }, style]}>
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
        {label}
      </Text>

      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors['ink-muted']}
        accessibilityLabel={label}
        secureTextEntry={secureTextEntry}
        keyboardType={keyboardType}
        autoComplete={autoComplete}
        textContentType={textContentType}
        autoCapitalize="none"
        autoCorrect={false}
        editable={editable}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onSubmitEditing={onSubmitEditing}
        returnKeyType={returnKeyType}
        style={{
          minHeight: space['5xl'],
          paddingHorizontal: space.md,
          paddingVertical: space.md,
          backgroundColor: colors.paper,
          borderWidth: borderWidth.thin,
          borderColor: error !== null ? colors.danger : focused ? colors.accent : colors.line,
          borderRadius: radius.md,
          color: colors.ink,
          fontFamily: fonts.body,
          fontSize: type.lead.fontSize,
          lineHeight: type.lead.lineHeight,
        }}
      />

      {error !== null ? (
        <Text
          accessibilityRole="alert"
          style={{
            color: colors.danger,
            fontFamily: fonts.body,
            fontSize: type.meta.fontSize,
            lineHeight: type.meta.lineHeight,
          }}
        >
          {error}
        </Text>
      ) : hint ? (
        <Text
          style={{
            color: colors['ink-muted'],
            fontFamily: fonts.body,
            fontSize: type.meta.fontSize,
            lineHeight: type.meta.lineHeight,
          }}
        >
          {hint}
        </Text>
      ) : null}
    </View>
  )
}
