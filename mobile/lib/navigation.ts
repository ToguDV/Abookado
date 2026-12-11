/*
 * The routes of the Android client.
 *
 * One native stack, typed once: `RootStackParamList` is the contract every
 * screen and every `navigate` call is checked against. The Android back button
 * and the back gesture are the native stack's own — no listener, no
 * `BackHandler` — because a screen that has to undo navigation by hand is a
 * screen that will forget to.
 */
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native'
import type { NativeStackNavigationProp, NativeStackScreenProps } from '@react-navigation/native-stack'

export type RootStackParamList = {
  /** The server address, before anything else can happen. */
  Setup: undefined
  /** A device token for the address Setup stored. */
  Login: undefined
  Library: undefined
  Book: { bookId: number }
  Reader: { bookId: number }
  Settings: undefined
}

export type RootRouteName = keyof RootStackParamList

export type RootNavigation = NativeStackNavigationProp<RootStackParamList>

export type RootScreenProps<Name extends RootRouteName> = NativeStackScreenProps<
  RootStackParamList,
  Name
>

/** `useNavigation` with the stack's routes, for a screen that has no props. */
export function useRootNavigation(): RootNavigation {
  return useNavigation<RootNavigation>()
}

/** `useRoute` with the stack's routes, typed by the route it names. */
export function useRootRoute<Name extends RootRouteName>(): RouteProp<RootStackParamList, Name> {
  return useRoute<RouteProp<RootStackParamList, Name>>()
}
