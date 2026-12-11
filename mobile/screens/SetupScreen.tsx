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
import { composeAddress, splitAddress, validateBaseUrl } from '../lib/config'
import { probeServer } from '../lib/api'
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

  const [address, setAddress] = useState(() => splitAddress(baseUrl ?? '').host)
  const [port, setPort] = useState(() => splitAddress(baseUrl ?? '').port)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function submit() {
    if (saving) return

    setSaving(true)
    setError(null)

    /* the two fields are one address: the port is its own field because it is
       the part of the address the deployment owns (ADR-0069) */
    const typed = composeAddress(address, port)
    const validated = validateBaseUrl(typed)
    if ('error' in validated) {
      setSaving(false)
      setError(validated.error.messageFor())
      return
    }

    /* Ask the address before the form asks for a password: an address nothing
       answers is not a library, and storing it would send the owner to a
       sign-in screen whose only possible answer is a 20 s timeout (ADR-0071). */
    const unreachable = await probeServer(validated.server.address)
    if (unreachable !== null) {
      setSaving(false)
      setError(unreachable)
      return
    }

    const before = baseUrl
    const changesServer = before !== null && validated.server.address !== before

    const refusal = await setServer(typed)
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
          placeholder="192.168.1.10"
          hint="Write just the host on your home network: 192.168.1.10 answers on port 8787. Add http:// or https:// to keep that scheme's own port."
          error={error}
          editable={!saving}
          keyboardType="url"
          autoComplete="url"
          returnKeyType="next"
        />

        <TextField
          label="Port"
          value={port}
          onChangeText={(next) => {
            setPort(next)
            setError(null)
          }}
          placeholder="8787"
          hint="The port the server listens on. Empty means the address decides: a bare host gets 8787, http:// keeps 80 and https:// keeps 443."
          editable={!saving}
          keyboardType="number-pad"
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
