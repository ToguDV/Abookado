/*
 * Login: the owner's single credential, exchanged for a device token.
 *
 * The request is `POST /api/auth/device` (never the web cookie route): the
 * phone keeps the token it gets back in the keystore, and the server keeps only
 * its hash. A server from before device tokens answers 404 there, and the form
 * says so — "it did not work" would send the owner hunting for a typo in a
 * password that was right.
 */
import { useEffect, useLayoutEffect, useState, type JSX } from 'react'
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { probeServer } from '../lib/api'
import { useRootNavigation } from '../lib/navigation'
import { useSession } from '../lib/session'
import { fonts } from '../theme/fonts'
import { tracking, useTheme } from '../theme'
import { Button } from '../components/Button'
import { TextField } from '../components/TextField'

export function LoginScreen(): JSX.Element {
  const { colors, type, radius, space } = useTheme()
  const { baseUrl, error, pending, signIn } = useSession()
  const navigation = useRootNavigation()
  const insets = useSafeAreaInsets()

  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)
  /* A sentence about a password typed against a different server is stale. */
  const [ignoreSessionError, setIgnoreSessionError] = useState(false)
  /* The address is checked before this form is answered: an address nothing
     listens on is the one failure a password cannot fix (ADR-0071). */
  const [unreachable, setUnreachable] = useState<string | null>(null)

  useEffect(() => {
    if (baseUrl === null) return
    let live = true
    void probeServer(baseUrl).then((sentence) => {
      if (live) setUnreachable(sentence)
    })
    return () => {
      live = false
    }
  }, [baseUrl])

  useLayoutEffect(() => {
    navigation.setOptions({ title: 'Sign in' })
  }, [navigation])

  async function submit() {
    if (pending) return

    if (baseUrl === null) {
      navigation.replace('Setup')
      return
    }

    if (username.trim() === '' || password === '') {
      setLocalError('Enter your username and your password.')
      return
    }

    setLocalError(null)
    setIgnoreSessionError(false)
    await signIn(baseUrl, username.trim(), password)
  }

  const message = localError ?? (ignoreSessionError ? null : error)
  /* the address's own sentence outranks nothing the form has to say about a
     password: it is the one failure typing cannot fix */
  const notice = message ?? unreachable

  return (
    <KeyboardAvoidingView
      style={{ flex: 1, backgroundColor: colors.canvas }}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={{
          padding: space.xl,
          paddingBottom: insets.bottom + space['4xl'],
          gap: space['2xl'],
        }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View style={{ gap: space.sm }}>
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
            Abookado
          </Text>
          <Text
            accessibilityRole="header"
            style={{
              color: colors.ink,
              fontFamily: fonts.display,
              fontSize: type.headline.fontSize,
              lineHeight: type.headline.lineHeight,
              letterSpacing: tracking.snug * type.headline.fontSize,
            }}
          >
            Sign in
          </Text>
          <Text
            selectable
            style={{
              color: colors['ink-muted'],
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            {baseUrl ?? 'No server yet'}
          </Text>
        </View>

        <View style={{ gap: space.lg }}>
          <TextField
            label="Username"
            value={username}
            onChangeText={(next) => {
              setUsername(next)
              setLocalError(null)
            }}
            placeholder="Your username"
            autoComplete="username"
            textContentType="username"
            editable={!pending}
            returnKeyType="next"
          />
          <TextField
            label="Password"
            value={password}
            onChangeText={(next) => {
              setPassword(next)
              setLocalError(null)
            }}
            placeholder="Your password"
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            editable={!pending}
            returnKeyType="go"
            onSubmitEditing={() => {
              void submit()
            }}
          />
        </View>

        {notice === null ? null : (
          <Text
            accessibilityRole="alert"
            style={{
              color: colors.danger,
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            {notice}
          </Text>
        )}

        <View style={{ gap: space.md }}>
          <Button
            label="Sign in"
            pending={pending}
            onPress={() => {
              void submit()
            }}
          />
          <Pressable
            accessibilityRole="link"
            accessibilityLabel="Change server"
            onPress={() => {
              setIgnoreSessionError(true)
              navigation.navigate('Setup')
            }}
            style={({ pressed }) => [
              {
                minHeight: space['5xl'],
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: radius.md,
                backgroundColor: pressed ? colors.wash : undefined,
              },
            ]}
          >
            <Text
              style={{
                color: colors['ink-soft'],
                fontFamily: fonts.body,
                fontSize: type.meta.fontSize,
                lineHeight: type.meta.lineHeight,
                textDecorationLine: 'underline',
              }}
            >
              Change server
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
