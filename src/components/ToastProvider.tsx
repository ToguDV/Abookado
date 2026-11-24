import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Toast } from './Toast'
import type { ToastTone } from './Toast'

export type ToastAction = { label: string; onClick: () => void }

export type ToastOptions = {
  message: string
  tone?: ToastTone
  /** milliseconds; `0` keeps it until dismissed */
  duration?: number
  action?: ToastAction
}

type ToastItem = ToastOptions & { id: string }

type ToastApi = {
  toast: (options: ToastOptions | string) => string
  dismiss: (id: string) => void
  clear: () => void
  toasts: ToastItem[]
}

type TimerEntry = { handle: number; remaining: number; startedAt: number }

const ToastContext = createContext<ToastApi | null>(null)

function useToastContext() {
  const context = useContext(ToastContext)
  if (!context) throw new Error('useToast must be used inside <ToastProvider>')
  return context
}

/** Imperative queue: `const { toast } = useToast()` */
export function useToast() {
  return useToastContext()
}

/**
 * Queue with a maximum of `max` items, auto-dismiss that pauses on hover and
 * focus, an undo action and a portal above the modals.
 */
export function ToastProvider({
  children,
  max = 3,
  duration = 5000,
}: {
  children: ReactNode
  max?: number
  duration?: number
}) {
  const [toasts, setToasts] = useState<ToastItem[]>([])
  const counter = useRef(0)
  const timers = useRef(new Map<string, TimerEntry>())

  const clearTimer = useCallback((id: string) => {
    const entry = timers.current.get(id)
    if (!entry) return
    window.clearTimeout(entry.handle)
    timers.current.delete(id)
  }, [])

  const schedule = useCallback(
    (id: string, delay: number) => {
      if (delay <= 0) return
      const handle = window.setTimeout(() => {
        timers.current.delete(id)
        setToasts((current) => current.filter((item) => item.id !== id))
      }, delay)
      timers.current.set(id, { handle, remaining: delay, startedAt: Date.now() })
    },
    [],
  )

  const dismiss = useCallback(
    (id: string) => {
      clearTimer(id)
      setToasts((current) => current.filter((item) => item.id !== id))
    },
    [clearTimer],
  )

  const clear = useCallback(() => {
    timers.current.forEach((entry) => window.clearTimeout(entry.handle))
    timers.current.clear()
    setToasts([])
  }, [])

  const toast = useCallback(
    (input: ToastOptions | string) => {
      const options = typeof input === 'string' ? { message: input } : input
      const id = `toast-${++counter.current}`
      setToasts((current) => [...current, { ...options, id }])
      schedule(id, options.duration ?? duration)
      return id
    },
    [duration, schedule],
  )

  /* keep the queue bounded (oldest out) without side effects inside the updater */
  useEffect(() => {
    if (toasts.length <= max) return
    const overflow = toasts.slice(0, toasts.length - max)
    overflow.forEach((item) => clearTimer(item.id))
    setToasts((current) => current.slice(-max))
  }, [toasts, max, clearTimer])

  useEffect(() => {
    const activeTimers = timers.current
    return () => {
      activeTimers.forEach((entry) => window.clearTimeout(entry.handle))
      activeTimers.clear()
    }
  }, [])

  const pause = useCallback((id: string) => {
    const entry = timers.current.get(id)
    if (!entry || entry.handle === 0) return
    window.clearTimeout(entry.handle)
    const remaining = Math.max(0, entry.remaining - (Date.now() - entry.startedAt))
    timers.current.set(id, { handle: 0, remaining, startedAt: Date.now() })
  }, [])

  const resume = useCallback(
    (id: string) => {
      const entry = timers.current.get(id)
      if (!entry || entry.handle !== 0) return
      schedule(id, entry.remaining)
    },
    [schedule],
  )

  const api = useMemo<ToastApi>(() => ({ toast, dismiss, clear, toasts }), [toast, dismiss, clear, toasts])

  return (
    <ToastContext.Provider value={api}>
      {children}
      <ToastStack toasts={toasts} onDismiss={dismiss} onPause={pause} onResume={resume} />
    </ToastContext.Provider>
  )
}

/** Portal that paints the queue; rendered by `ToastProvider`. */
export function ToastStack({
  toasts,
  onDismiss,
  onPause,
  onResume,
}: {
  toasts: ToastItem[]
  onDismiss: (id: string) => void
  onPause: (id: string) => void
  onResume: (id: string) => void
}) {
  if (typeof document === 'undefined') return null

  return createPortal(
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-overlay flex justify-center px-4 sm:bottom-6">
      <div aria-live="polite" aria-atomic="false" className="flex w-full max-w-sm flex-col gap-2">
        {toasts.map((item) => (
          <div
            key={item.id}
            className="pointer-events-auto w-full animate-rise"
            onMouseEnter={() => onPause(item.id)}
            onMouseLeave={() => onResume(item.id)}
            onFocusCapture={() => onPause(item.id)}
            onBlurCapture={() => onResume(item.id)}
          >
            <Toast
              message={item.message}
              tone={item.tone}
              className="w-full"
              actionLabel={item.action?.label}
              onAction={
                item.action
                  ? () => {
                      item.action?.onClick()
                      onDismiss(item.id)
                    }
                  : undefined
              }
              onDismiss={() => onDismiss(item.id)}
            />
          </div>
        ))}
      </div>
    </div>,
    document.body,
  )
}
