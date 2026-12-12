/*
 * The session of this phone.
 *
 * The credential is a device token, minted once by `POST /api/auth/device` and
 * kept in the platform's secure store — the Android keystore, never
 * `AsyncStorage` and never a file. The server keeps only the token's hash, and
 * the token is fixed: it does not slide, so a phone that was lost can be
 * revoked from another device instead of quietly renewing itself (ADR-0041).
 *
 * The address is kept beside it, because a token means nothing without the
 * server that minted it: changing the address forgets the token.
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type JSX,
  type ReactNode,
} from 'react'
import * as Device from 'expo-device'
import * as SecureStore from 'expo-secure-store'
import type { SessionUser } from '../../shared/auth.ts'
import { ApiClient, ApiError, signInErrorMessage } from './api'
import { validateBaseUrl } from './config'

const BASE_URL_KEY = 'library.base-url'
const TOKEN_KEY = 'library.device-token'
const DEVICE_ID_KEY = 'library.device-id'
const USERNAME_KEY = 'library.username'

export type SessionStatus = 'loading' | 'signed-out' | 'signed-in'

export type SessionApi = {
  status: SessionStatus
  /** The signed-in owner; also set from the stored name while offline. */
  user: SessionUser | null
  /**
   * The address this phone stores, before it is put to the address rules.
   * It is the origin the offline store records: a store whose rows were
   * written for another address belongs to another library, even when this
   * build cannot parse that address (ADR-0079).
   */
  storedAddress: string | null
  /** The normalized server address, or `null` before Setup. */
  baseUrl: string | null
  /** The row this phone's token belongs to, for the device list. */
  deviceId: string | null
  /** The sentence a form shows for the last failed attempt. */
  error: string | null
  /** A sign-in or sign-out is in flight. */
  pending: boolean
  /** The client every signed-in screen calls; `null` before sign-in. */
  api: ApiClient | null
  /** Saves the address, then mints a device token for it. */
  signIn: (baseUrl: string, username: string, password: string, label?: string) => Promise<boolean>
  /** Revokes this device's token when the server is reachable, then forgets it. */
  signOut: () => Promise<void>
  /** Stores a validated address; returns the sentence when it was refused. */
  setServer: (baseUrl: string) => Promise<string | null>
  /** Forgets the address and the token: the app goes back to Setup. */
  forgetServer: () => Promise<void>
}

const SessionContext = createContext<SessionApi | null>(null)

/** 64 characters is the route's limit for a label (`shared/auth.ts`). */
function deviceLabel(): string {
  const name = Device.deviceName ?? Device.modelName ?? 'Android device'
  return name.slice(0, 64)
}

async function readStored(key: string): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(key)
  } catch {
    /* an unavailable keystore is "nothing stored", not a crash on launch */
    return null
  }
}

async function writeStored(key: string, value: string): Promise<void> {
  try {
    await SecureStore.setItemAsync(key, value)
  } catch {
    /* a sign-in that cannot be remembered still works for this run */
  }
}

async function forgetStored(keys: string[]): Promise<void> {
  await Promise.all(
    keys.map(async (key) => {
      try {
        await SecureStore.deleteItemAsync(key)
      } catch {
        /* nothing to delete, or no keystore: either way it is gone */
      }
    }),
  )
}

export function SessionProvider({ children }: { children: ReactNode }): JSX.Element {
  const [status, setStatus] = useState<SessionStatus>('loading')
  const [user, setUser] = useState<SessionUser | null>(null)
  const [storedAddress, setStoredAddress] = useState<string | null>(null)
  const [baseUrl, setBaseUrl] = useState<string | null>(null)
  const [token, setToken] = useState<string | null>(null)
  const [deviceId, setDeviceId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  /* the client is rebuilt when the credential changes, and a 401 on it means
     "this token is dead" — not "this request was wrong" */
  const signOut = useCallback(async () => {
    setPending(true)

    if (baseUrl && token && deviceId) {
      try {
        await new ApiClient({ baseUrl, token }).revokeDevice(deviceId)
      } catch {
        /* a dead network leaves the row to expire: the phone still forgets */
      }
    }

    await forgetStored([TOKEN_KEY, DEVICE_ID_KEY, USERNAME_KEY])
    setToken(null)
    setDeviceId(null)
    setUser(null)
    setStatus('signed-out')
    setError(null)
    setPending(false)
  }, [baseUrl, token, deviceId])

  const api = useMemo<ApiClient | null>(() => {
    if (!baseUrl || !token) return null
    return new ApiClient({
      baseUrl,
      token,
      onUnauthorized: () => {
        void signOut()
      },
    })
  }, [baseUrl, token, signOut])

  /* the stored credential is the source of truth: ask the server on launch */
  useEffect(() => {
    let active = true

    async function boot() {
      const storedUrl = await readStored(BASE_URL_KEY)
      const validated = storedUrl === null ? null : validateBaseUrl(storedUrl)

      if (validated === null || 'error' in validated) {
        if (active) {
          /* an address this build cannot read still names a server whose rows
             are in the offline store, so the store can be left behind on the
             next switch rather than inherited (ADR-0079) */
          setStoredAddress(storedUrl)
          setStatus('signed-out')
        }
        return
      }

      const address = validated.server.address
      const storedToken = await readStored(TOKEN_KEY)
      if (!active) return

      setStoredAddress(address)
      setBaseUrl(address)
      if (storedToken === null) {
        setStatus('signed-out')
        return
      }

      setToken(storedToken)
      setDeviceId(await readStored(DEVICE_ID_KEY))
      const username = await readStored(USERNAME_KEY)
      if (!active) return

      try {
        const session = await new ApiClient({ baseUrl: address, token: storedToken }).me()
        if (!active) return
        setUser(session.user)
        setStatus('signed-in')
      } catch (failure) {
        if (!active) return
        if (failure instanceof ApiError && failure.status === 401) {
          await forgetStored([TOKEN_KEY, DEVICE_ID_KEY, USERNAME_KEY])
          if (!active) return
          setToken(null)
          setDeviceId(null)
          setStatus('signed-out')
          return
        }

        /* no network is not a dead session: the shell opens the library, every
           call it makes fails honestly, and the first 401 signs out */
        if (username !== null) {
          setUser({ username })
          setStatus('signed-in')
        } else {
          setStatus('signed-out')
        }
      }
    }

    void boot()
    return () => {
      active = false
    }
  }, [])

  const signIn = useCallback(
    async (rawBaseUrl: string, username: string, password: string, label?: string) => {
      setPending(true)
      setError(null)

      try {
        const validated = validateBaseUrl(rawBaseUrl)
        if ('error' in validated) {
          setError(validated.error.messageFor())
          setStatus('signed-out')
          return false
        }

        const address = validated.server.address
        const minted = await new ApiClient({ baseUrl: address }).createDevice({
          username,
          password,
          label: label?.trim() || deviceLabel(),
        })

        await Promise.all([
          writeStored(BASE_URL_KEY, address),
          writeStored(TOKEN_KEY, minted.token),
          writeStored(DEVICE_ID_KEY, minted.device.id),
          writeStored(USERNAME_KEY, username),
        ])

        setBaseUrl(address)
        setStoredAddress(address)
        setToken(minted.token)
        setDeviceId(minted.device.id)
        setUser({ username })
        setStatus('signed-in')
        return true
      } catch (failure) {
        setError(signInErrorMessage(failure))
        setStatus('signed-out')
        return false
      } finally {
        setPending(false)
      }
    },
    [],
  )

  const setServer = useCallback(
    async (rawBaseUrl: string) => {
      const validated = validateBaseUrl(rawBaseUrl)
      if ('error' in validated) return validated.error.messageFor()

      const address = validated.server.address
      /* a token belongs to the server that minted it: a new address forgets it */
      if (baseUrl !== null && baseUrl !== address) {
        await forgetStored([TOKEN_KEY, DEVICE_ID_KEY, USERNAME_KEY])
        setToken(null)
        setDeviceId(null)
        setUser(null)
        setStatus('signed-out')
      }

      await writeStored(BASE_URL_KEY, address)
      setBaseUrl(address)
      setStoredAddress(address)
      return null
    },
    [baseUrl],
  )

  const forgetServer = useCallback(async () => {
    /* The token belongs to the server being left: revoke it while the address
       is still known, and forget it either way. */
    if (baseUrl && token && deviceId) {
      try {
        await new ApiClient({ baseUrl, token }).revokeDevice(deviceId)
      } catch {
        /* a dead network leaves the row to expire */
      }
    }

    await forgetStored([BASE_URL_KEY, TOKEN_KEY, DEVICE_ID_KEY, USERNAME_KEY])
    setBaseUrl(null)
    setStoredAddress(null)
    setToken(null)
    setDeviceId(null)
    setUser(null)
    setStatus('signed-out')
    setError(null)
  }, [baseUrl, token, deviceId])

  const value = useMemo<SessionApi>(
    () => ({
      status,
      user,
      storedAddress,
      baseUrl,
      deviceId,
      error,
      pending,
      api,
      signIn,
      signOut,
      setServer,
      forgetServer,
    }),
    [
      status,
      user,
      storedAddress,
      baseUrl,
      deviceId,
      error,
      pending,
      api,
      signIn,
      signOut,
      setServer,
      forgetServer,
    ],
  )

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
}

export function useSession(): SessionApi {
  const session = useContext(SessionContext)
  if (!session) throw new Error('useSession must be used inside <SessionProvider>')
  return session
}

/** The client, for a screen that only exists once the owner is signed in. */
export function useApi(): ApiClient {
  const { api } = useSession()
  if (!api) throw new Error('useApi needs a signed-in session')
  return api
}
