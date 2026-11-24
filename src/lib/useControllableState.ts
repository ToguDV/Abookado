import { useCallback, useEffect, useRef, useState } from 'react'

/**
 * One state, two modes: `value` makes it controlled, otherwise it keeps its own
 * state. The setter is stable, so it can be used inside effects without
 * re-subscribing on every render.
 */
export function useControllableState<T>({
  value,
  defaultValue,
  onChange,
}: {
  value?: T
  defaultValue: T
  onChange?: (value: T) => void
}) {
  const [internal, setInternal] = useState(defaultValue)
  const isControlled = value !== undefined
  const current = isControlled ? (value as T) : internal

  const currentRef = useRef(current)
  const isControlledRef = useRef(isControlled)
  const onChangeRef = useRef(onChange)

  useEffect(() => {
    currentRef.current = current
    isControlledRef.current = isControlled
    onChangeRef.current = onChange
  }, [current, isControlled, onChange])

  const setValue = useCallback((next: T | ((previous: T) => T)) => {
    const previous = currentRef.current
    const resolved = typeof next === 'function' ? (next as (previous: T) => T)(previous) : next
    currentRef.current = resolved
    if (!isControlledRef.current) setInternal(resolved)
    onChangeRef.current?.(resolved)
  }, [])

  return [current, setValue] as const
}
