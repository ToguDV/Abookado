/*
 * Settings — what this phone is, what it may do, and how to leave.
 *
 * Server, account, devices, offline copies and the app's own version. The
 * device list is the point of the bearer model (ADR-0041): the owner can see
 * every token that was minted and revoke one from here, and this phone owns the
 * only row it cannot revoke by accident — its own, marked "This phone".
 */
import { useCallback, useLayoutEffect, useState, type JSX, type ReactNode } from 'react'
import { ActivityIndicator, Alert, ScrollView, Text, View } from 'react-native'
import { useFocusEffect } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import type { DeviceInfo } from '../../shared/auth.ts'
import { libraryErrorMessage } from '../lib/api'
import { useOffline } from '../lib/offline/provider'
import { refusalsOf, refusedCount, type Refusals } from '../lib/offline/queue'
import { useRootNavigation } from '../lib/navigation'
import { useApi, useSession } from '../lib/session'
import { fonts } from '../theme/fonts'
import { borderWidth, tracking, useTheme } from '../theme'
import { Badge } from '../components/Badge'
import { Button } from '../components/Button'
import { ErrorState } from '../components/ErrorState'
import { SectionHeading } from '../components/SectionHeading'
import { formatCount, formatDate } from '../components/format'

/** The app the owner installed, which is this package's version. */
const { version } = require('../../package.json') as { version: string }

/**
 * What a refused pass means for what the owner wrote. The three refusals end
 * differently — a create keeps its text here, a refused removal spends the
 * entry and the row comes back, a refused position is gone — so one sentence
 * claiming they all stayed would be false for two of them (ADR-0073).
 */
function refusalNotice(refusals: Refusals): string {
  const parts: string[] = []
  if (refusals.kept > 0) {
    parts.push(
      `${formatCount(refusals.kept, 'annotation stays', 'annotations stay')} on this phone, marked Not synced.`,
    )
  }
  if (refusals.removals > 0) {
    parts.push(
      `${formatCount(refusals.removals, 'removal was', 'removals were')} refused, so ${refusals.removals === 1 ? 'it comes' : 'they come'} back on the next refresh.`,
    )
  }
  if (refusals.positions > 0) {
    parts.push(
      `${formatCount(refusals.positions, 'reading position was', 'reading positions were')} discarded.`,
    )
  }
  const total = refusedCount(refusals)
  return `The library refused ${formatCount(total, 'change', 'changes')}. ${parts.join(' ')}`
}

function Section({ title, children }: { title: string; children: ReactNode }): JSX.Element {
  const { colors, radius, space } = useTheme()

  return (
    <View style={{ gap: space.md }}>
      <SectionHeading title={title} />
      <View
        style={{
          gap: space.md,
          padding: space.md,
          backgroundColor: colors.paper,
          borderWidth: borderWidth.thin,
          borderColor: colors.line,
          borderRadius: radius.lg,
        }}
      >
        {children}
      </View>
    </View>
  )
}

function InfoRow({
  label,
  value,
  selectable = false,
}: {
  label: string
  value: string
  selectable?: boolean
}): JSX.Element {
  const { colors, type, space } = useTheme()

  return (
    <View style={{ gap: space.xs }}>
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
      <Text
        selectable={selectable}
        style={{
          color: colors.ink,
          fontFamily: fonts.body,
          fontSize: type.body.fontSize,
          lineHeight: type.body.lineHeight,
        }}
      >
        {value}
      </Text>
    </View>
  )
}

export function SettingsScreen(): JSX.Element {
  const { colors, type, space } = useTheme()
  const { baseUrl, user, deviceId, pending, signOut, forgetServer } = useSession()
  const api = useApi()
  const offline = useOffline()
  const navigation = useRootNavigation()
  const insets = useSafeAreaInsets()

  useLayoutEffect(() => {
    navigation.setOptions({ title: 'Settings' })
  }, [navigation])

  const [devices, setDevices] = useState<DeviceInfo[] | null>(null)
  const [devicesLoading, setDevicesLoading] = useState(true)
  const [devicesError, setDevicesError] = useState<string | null>(null)
  const [revokeError, setRevokeError] = useState<string | null>(null)
  const [revoking, setRevoking] = useState<string | null>(null)

  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState<string | null>(null)
  const [syncSettled, setSyncSettled] = useState<string | null>(null)

  const loadDevices = useCallback(async () => {
    setDevicesLoading(true)
    setDevicesError(null)

    try {
      const rows = await api.listDevices()
      /* this phone first, then the ones that have been around longest */
      setDevices(
        [...rows].sort((left, right) => {
          if (left.id === deviceId) return -1
          if (right.id === deviceId) return 1
          return left.createdAt - right.createdAt
        }),
      )
    } catch (failure) {
      setDevicesError(libraryErrorMessage(failure))
    } finally {
      setDevicesLoading(false)
    }
  }, [api, deviceId])

  useFocusEffect(
    useCallback(() => {
      void loadDevices()
    }, [loadDevices]),
  )

  const revoke = useCallback(
    async (id: string) => {
      setRevoking(id)
      setRevokeError(null)
      try {
        await api.revokeDevice(id)
        await loadDevices()
      } catch (failure) {
        setRevokeError(libraryErrorMessage(failure))
      } finally {
        setRevoking(null)
      }
    },
    [api, loadDevices],
  )

  function confirmRevoke(device: DeviceInfo) {
    Alert.alert(
      'Revoke this phone?',
      `"${device.label}" loses access the next time it reaches the server. You can sign in on it again with your password.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Revoke',
          style: 'destructive',
          onPress: () => {
            void revoke(device.id)
          },
        },
      ],
    )
  }

  function confirmSignOut() {
    Alert.alert(
      'Sign out?',
      'This phone forgets its token. Your downloaded books and queued changes stay on the phone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign out',
          style: 'destructive',
          onPress: () => {
            void signOut()
          },
        },
      ],
    )
  }

  function confirmForgetServer() {
    const queued = offline.pendingCount
    Alert.alert(
      'Change server?',
      queued > 0
        ? `${formatCount(queued, 'change is', 'changes are')} still waiting to sync. This phone tries to send ${queued === 1 ? 'it' : 'them'} first, and will not change servers if it cannot — the queue is the only copy of ${queued === 1 ? 'that change' : 'those changes'}.`
        : 'This phone forgets the address, its token, and every book saved for offline from this server.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Change server',
          style: 'destructive',
          onPress: () => {
            void changeServer()
          },
        },
      ],
    )
  }

  async function changeServer(discardPending = false) {
    /* Downloads and queued writes belong to the server being left: they are
       flushed first, and a pass that cannot send them refuses the change
       rather than deleting the only copy of a write (ADR-0079). */
    let report: Awaited<ReturnType<typeof offline.reset>>
    try {
      report = await offline.reset({ discardPending })
    } catch {
      Alert.alert(
        'The phone could not leave this server',
        'The offline store could not be cleared, so the address was kept. Nothing has been removed; try again.',
      )
      return
    }

    if (report.outcome === 'refused') {
      /* The refusal is the safe answer while the library exists, but it is not
         a lock-out: the owner is the only one who knows the library is gone,
         so the same alert offers to lose the queue by name and by count. */
      const queued = report.pending
      Alert.alert(
        'Queued changes could not be sent',
        `${formatCount(queued, 'change is', 'changes are')} still waiting for this library. Connect to it and use Sync now to send ${queued === 1 ? 'it' : 'them'}, or discard ${queued === 1 ? 'it' : 'them'} and change servers anyway — what is still queued exists only on this phone.`,
        [
          { text: 'Keep them', style: 'cancel' },
          {
            text: `Discard ${formatCount(queued, 'change', 'changes')} and continue`,
            style: 'destructive',
            onPress: () => {
              void changeServer(true)
            },
          },
        ],
      )
      return
    }

    await forgetServer()
  }

  async function syncNow() {
    if (syncing) return
    setSyncing(true)
    setSyncError(null)
    setSyncSettled(null)
    try {
      const result = await offline.flush()
      await offline.refresh()
      /* A refusal is the one answer that must not be silent: the queue drops
       * the entry, so without this the count would simply fall to zero as if
       * the change had been sent (ADR-0037, ADR-0040, ADR-0073). */
      if (result === null) {
        setSyncError('Could not sync the queued changes. Check the connection and try again.')
        return
      }
      const refusals = refusalsOf(result.progress, result.annotations)
      const refused = refusedCount(refusals)
      const superseded = result.annotations.superseded.length
      if (result.unauthorized) {
        setSyncError('This phone is signed out. Sign in again to sync.')
      } else if (refused > 0) {
        setSyncError(refusalNotice(refusals))
      } else if (superseded > 0) {
        setSyncSettled(
          `${formatCount(superseded, 'annotation was', 'annotations were')} removed on another device.`,
        )
      } else if (result.pending > 0) {
        setSyncError(
          `${formatCount(result.pending, 'change is', 'changes are')} still waiting: the library could not be reached.`,
        )
      } else {
        setSyncSettled('Everything queued has been sent.')
      }
    } catch {
      setSyncError('Could not sync the queued changes. Check the connection and try again.')
    } finally {
      setSyncing(false)
    }
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.canvas }}
      contentContainerStyle={{
        padding: space.lg,
        paddingBottom: insets.bottom + space['4xl'],
        gap: space['2xl'],
      }}
    >
      <Section title="Server">
        <InfoRow label="Address" value={baseUrl ?? 'Not set'} selectable />
        <Button
          label="Change server"
          variant="secondary"
          onPress={confirmForgetServer}
          accessibilityHint="Forgets this address and token and opens the setup screen"
        />
      </Section>

      <Section title="Account">
        <InfoRow label="Signed in as" value={user?.username ?? 'Nobody'} />
        <Button
          label="Sign out"
          variant="danger"
          pending={pending}
          disabled={pending}
          onPress={confirmSignOut}
          accessibilityHint="Revokes this phone's token and returns to the sign-in screen"
        />
      </Section>

      <Section title="Devices">
        <Text
          style={{
            color: colors['ink-muted'],
            fontFamily: fonts.body,
            fontSize: type.meta.fontSize,
            lineHeight: type.meta.lineHeight,
          }}
        >
          Every phone holds its own token. Revoke one and it has to sign in again.
        </Text>

        {devicesError !== null ? (
          <ErrorState
            message={devicesError}
            onRetry={() => {
              void loadDevices()
            }}
            title="The devices could not load"
          />
        ) : devicesLoading && devices === null ? (
          <ActivityIndicator color={colors.accent} accessibilityLabel="Loading devices" />
        ) : devices !== null && devices.length === 0 ? (
          <Text
            style={{
              color: colors['ink-muted'],
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            No device is signed in.
          </Text>
        ) : (
          (devices ?? []).map((device, index) => {
            const current = device.id === deviceId
            return (
              <View
                key={device.id}
                style={{
                  gap: space.sm,
                  paddingTop: index === 0 ? 0 : space.md,
                  borderTopWidth: index === 0 ? 0 : borderWidth.thin,
                  borderTopColor: colors.line,
                }}
              >
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'flex-start',
                    justifyContent: 'space-between',
                    gap: space.sm,
                  }}
                >
                  <View style={{ flex: 1, gap: space.xs }}>
                    <Text
                      style={{
                        color: colors.ink,
                        fontFamily: fonts.body,
                        fontSize: type.body.fontSize,
                        lineHeight: type.body.lineHeight,
                      }}
                    >
                      {device.label}
                    </Text>
                    <Text
                      style={{
                        color: colors['ink-muted'],
                        fontFamily: fonts.body,
                        fontSize: type.meta.fontSize,
                        lineHeight: type.meta.lineHeight,
                      }}
                    >
                      {current
                        ? "This phone's token"
                        : `Added ${formatDate(device.createdAt)}`}
                    </Text>
                  </View>
                  {current ? <Badge variant="accent">This phone</Badge> : null}
                </View>

                {current ? null : (
                  <Button
                    label="Revoke"
                    accessibilityLabel={`Revoke ${device.label}`}
                    variant="secondary"
                    pending={revoking === device.id}
                    disabled={revoking !== null}
                    onPress={() => confirmRevoke(device)}
                    accessibilityHint={`Signs ${device.label} out of the library`}
                  />
                )}
              </View>
            )
          })
        )}

        {revokeError === null ? null : (
          <Text
            accessibilityRole="alert"
            style={{
              color: colors.danger,
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            {revokeError}
          </Text>
        )}
      </Section>

      <Section title="Offline">
        <InfoRow
          label="Saved on this phone"
          value={formatCount(offline.saved.size, 'book', 'books')}
        />
        <InfoRow label="Waiting to sync" value={formatCount(offline.pendingCount, 'change', 'changes')} />
        <Button
          label="Sync now"
          variant="secondary"
          pending={syncing}
          disabled={!offline.ready}
          onPress={() => {
            void syncNow()
          }}
          accessibilityHint="Sends the queued reading positions and notes"
        />
        {syncError === null ? null : (
          <Text
            accessibilityRole="alert"
            style={{
              color: colors.danger,
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            {syncError}
          </Text>
        )}
        {syncSettled === null ? null : (
          <Text
            style={{
              color: colors['ink-muted'],
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            {syncSettled}
          </Text>
        )}
      </Section>

      <Section title="About">
        <InfoRow label="Version" value={version} />
        <InfoRow label="Platform" value="Android" />
        <InfoRow label="Reading" value="EPUB and PDF on this phone. AZW3 stays on the desktop app." />
      </Section>
    </ScrollView>
  )
}
