/*
 * The app shell: providers, then one native stack.
 *
 * Order matters. Safe area and theme are visual; the session is the address and
 * the device token; offline is local bytes and queued writes; navigation is
 * last, because the routes it offers depend on who is signed in. The Android
 * back button and gesture belong to the native stack — no `BackHandler`, no
 * listener — and each screen is a plain function that reads the theme and the
 * session through their hooks.
 */
import { useMemo, type JSX } from 'react'
import { ActivityIndicator, View } from 'react-native'
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  type Theme as NavigationTheme,
} from '@react-navigation/native'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { StatusBar } from 'expo-status-bar'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { useRootRoute, type RootStackParamList } from './lib/navigation'
import { OfflineProvider } from './lib/offline/provider'
import { SessionProvider, useSession } from './lib/session'
import { ReaderRoute } from './reader/ReaderRoute'
import { BookScreen } from './screens/BookScreen'
import { LibraryScreen } from './screens/LibraryScreen'
import { LoginScreen } from './screens/LoginScreen'
import { SettingsScreen } from './screens/SettingsScreen'
import { SetupScreen } from './screens/SetupScreen'
import { ThemeProvider, useTheme } from './theme'
import { fonts } from './theme/fonts'

const Stack = createNativeStackNavigator<RootStackParamList>()

/**
 * React Navigation paints its own surfaces — the card behind a screen, the
 * header — so its theme is built from the same tokens the screens use. Without
 * this a dark phone would flash a white card on every push.
 */
function useNavigationTheme(): NavigationTheme {
  const { mode, colors } = useTheme()
  const base = mode === 'dark' ? DarkTheme : DefaultTheme

  return useMemo(
    () => ({
      ...base,
      dark: mode === 'dark',
      colors: {
        ...base.colors,
        primary: colors.accent,
        background: colors.canvas,
        card: colors.shell,
        text: colors.ink,
        border: colors.line,
        notification: colors.danger,
      },
    }),
    [base, colors, mode],
  )
}

/** The reader route carries an id; the engine decision is `ReaderRoute`'s. */
function ReaderScreen(): JSX.Element {
  const { bookId } = useRootRoute<'Reader'>().params
  return <ReaderRoute bookId={bookId} />
}

function RootNavigator(): JSX.Element {
  const { status, baseUrl } = useSession()
  const { mode, colors, type } = useTheme()
  const navigationTheme = useNavigationTheme()

  /* one question at launch: is there a token that still works? */
  if (status === 'loading') {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors.canvas,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }

  const signedIn = status === 'signed-in'

  return (
    <NavigationContainer theme={navigationTheme}>
      <StatusBar style={mode === 'dark' ? 'light' : 'dark'} />
      <Stack.Navigator
        initialRouteName={
          signedIn ? 'Library' : baseUrl !== null ? 'Login' : 'Setup'
        }
        screenOptions={{
          headerStyle: { backgroundColor: colors.shell },
          headerTintColor: colors.ink,
          headerTitleStyle: {
            fontSize: type.title.fontSize,
            fontFamily: fonts.display,
            fontWeight: '400',
          },
          contentStyle: { backgroundColor: colors.canvas },
        }}
      >
        {/* the first registered screen is the one a cold start lands on */}
        {signedIn ? (
          <Stack.Screen
            name="Library"
            component={LibraryScreen}
            options={{ headerShown: false }}
          />
        ) : null}
        {signedIn ? <Stack.Screen name="Book" component={BookScreen} /> : null}
        {signedIn ? (
          <Stack.Screen
            name="Reader"
            component={ReaderScreen}
            options={{ headerShown: false }}
          />
        ) : null}
        {signedIn ? <Stack.Screen name="Settings" component={SettingsScreen} /> : null}
        {/* both signed-out screens are always registered: Setup can name
            Login the moment the address is stored, with no wait for the
            navigator to commit a new screen list */}
        {!signedIn ? (
          <Stack.Screen
            name="Login"
            component={LoginScreen}
            options={{ headerShown: false }}
          />
        ) : null}
        {!signedIn ? (
          <Stack.Screen
            name="Setup"
            component={SetupScreen}
            options={{ headerShown: false }}
          />
        ) : null}
      </Stack.Navigator>
    </NavigationContainer>
  )
}

export default function App(): JSX.Element {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <SessionProvider>
          <OfflineProvider>
            <RootNavigator />
          </OfflineProvider>
        </SessionProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  )
}
