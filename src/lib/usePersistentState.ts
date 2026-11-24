import { useEffect, useState } from 'react'

/**
 * `useState` mirrored to `localStorage`. Used by the reader settings demo so the
 * typography choices survive a reload.
 */
export function usePersistentState<T>(key: string, initial: T) {
  const [state, setState] = useState<T>(() => {
    try {
      const stored = window.localStorage.getItem(key)
      return stored ? (JSON.parse(stored) as T) : initial
    } catch {
      return initial
    }
  })

  useEffect(() => {
    try {
      window.localStorage.setItem(key, JSON.stringify(state))
    } catch {
      /* storage can be unavailable in private mode: keep the in-memory state */
    }
  }, [key, state])

  return [state, setState] as const
}
