import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'

const focusableSelector =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

type TrapEntry = { close: () => void }

/* Active traps form a stack: only the topmost one answers Escape and Tab. */
const trapStack: TrapEntry[] = []
let savedBodyOverflow: string | null = null

/**
 * Locks the page, keeps Tab inside the panel, closes on Escape (optional) and
 * restores focus to the element that opened the panel. Nested overlays close
 * one at a time and hold the scroll lock until the last one is gone.
 */
export function useFocusTrap(
  panelRef: RefObject<HTMLElement | null>,
  active: boolean,
  onClose?: () => void,
  closeOnEscape = true,
) {
  const closeRef = useRef(onClose)

  useEffect(() => {
    closeRef.current = onClose
  }, [onClose])

  useEffect(() => {
    if (!active) return
    const panel = panelRef.current
    const previouslyFocused = document.activeElement as HTMLElement | null
    const entry: TrapEntry = { close: () => closeRef.current?.() }
    if (trapStack.length === 0) {
      savedBodyOverflow = document.body.style.overflow
      document.body.style.overflow = 'hidden'
    }
    trapStack.push(entry)
    ;(
      panel?.querySelector<HTMLElement>('[data-autofocus]') ??
      panel?.querySelector<HTMLElement>(focusableSelector)
    )?.focus()

    const onKeyDown = (event: KeyboardEvent) => {
      if (trapStack[trapStack.length - 1] !== entry) return
      if (event.key === 'Escape') {
        if (!closeOnEscape) return
        event.preventDefault()
        /* the panel owns Escape: a window-level reader shortcut must not also fire */
        event.stopPropagation()
        entry.close()
        return
      }
      if (event.key !== 'Tab' || !panel) return
      const items = Array.from(panel.querySelectorAll<HTMLElement>(focusableSelector)).filter(
        (element) => element.offsetParent !== null,
      )
      if (items.length === 0) return
      const first = items[0]
      const last = items[items.length - 1]
      if (event.shiftKey && (document.activeElement === first || !panel.contains(document.activeElement))) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)

    return () => {
      document.removeEventListener('keydown', onKeyDown)
      const index = trapStack.indexOf(entry)
      if (index !== -1) trapStack.splice(index, 1)
      if (trapStack.length === 0 && savedBodyOverflow !== null) {
        document.body.style.overflow = savedBodyOverflow
        savedBodyOverflow = null
      }
      if (previouslyFocused?.isConnected) previouslyFocused.focus()
    }
  }, [active, closeOnEscape, panelRef])
}
