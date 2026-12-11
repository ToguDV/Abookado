/*
 * Setup: the address of the owner's server.
 *
 * The address is stored before anything is requested — the server is the thing
 * a request needs. A bare host is completed to `http://…:8787` by the address
 * rules (`lib/config.ts`), and an `https://` address behind a reverse proxy is
 * taken as written. The form only stores it; Login is the screen that talks to
 * the server.
 */
import { useState, type JSX } from 'react'
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { validateBaseUrl } from '../lib/config'
import { useRootNavigation } from '../lib/navigation'
import { useOffline } from '../lib/offline/provider'
import { useSession } from '../lib/session'
import { fonts } from '../theme/fonts'
import { tracking, useTheme } from '../theme'
import { Button } from '../components/Button'
import { TextField } from '../components/TextField'

export function SetupScreen(): JSX.Element {
  const { colors, type, space } = useTheme()
  const { baseUrl, setServer } = useSession()
  const navigation = useRootNavigation()
  const offline = useOffline()
  const insets = useSafeAreaInsets()

  const [address, setAddress] = useState(baseUrl ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function submit() {
    if (saving) return

    setSaving(true)
    setError(null)

    const before = baseUrl
    const validated = validateBaseUrl(address)
    const changesServer =
      before !== null && !('error' in validated) && validated.server.address !== before

    const refusal = await setServer(address)
    setSaving(false)

    if (refusal !== null) {
      setError(refusal)
      return
    }

    /* A different server is a different library: the saved books and the
       queued writes of the previous one must not answer for it. */
    if (changesServer) {
      try {
        await offline.reset()
      } catch {
        /* a store that cannot be read is still a store to leave behind */
      }
    }

    /* Login is registered whenever this screen is, so the route exists now */
    navigation.replace('Login')
  }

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
              fontSize: type.display.fontSize,
              lineHeight: type.display.lineHeight,
              letterSpacing: tracking.tight * type.display.fontSize,
            }}
          >
            {'Your library,\nin your pocket.'}
          </Text>
        </View>

        <Text
          style={{
            color: colors['ink-soft'],
            fontFamily: fonts.body,
            fontSize: type.body.fontSize,
            lineHeight: type.body.lineHeight,
          }}
        >
          Enter the address of the machine running your library server. This phone keeps
          the address; your password is exchanged for a token you can revoke later.
        </Text>

        <TextField
          label="Address"
          value={address}
          onChangeText={(next) => {
            setAddress(next)
            setError(null)
          }}
          placeholder="192.168.1.10:8787"
          hint="Use http:// on your home network. Use https:// when a reverse proxy sits in front of the server."
          error={error}
          editable={!saving}
          keyboardType="url"
          autoComplete="url"
          returnKeyType="go"
          onSubmitEditing={() => {
            void submit()
          }}
        />

        <Button
          label="Continue"
          pending={saving}
          onPress={() => {
            void submit()
          }}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
