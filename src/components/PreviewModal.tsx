import { useRef } from 'react'
import { createPortal } from 'react-dom'
import type { LibraryBook } from '../lib/books'
import { useFocusTrap } from '../lib/useFocusTrap'
import { PreviewSheet } from './PreviewSheet'

export function PreviewModal({ book, onClose }: { book: LibraryBook | null; onClose: () => void }) {
  const panelRef = useRef<HTMLDivElement>(null)
  // PreviewSheet owns the Escape key, so the trap only keeps Tab inside.
  useFocusTrap(panelRef, Boolean(book), onClose, false)

  if (!book) return null

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${book.title} preview`}
      className="fixed inset-0 z-overlay flex items-center justify-center p-3 sm:p-6"
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 animate-fade bg-scrim/40 backdrop-blur-[2px] dark:bg-scrim/70"
      />
      <div ref={panelRef} className="relative w-full max-w-[860px] animate-rise">
        <PreviewSheet book={book} onClose={onClose} keyboard />
      </div>
    </div>,
    document.body,
  )
}
