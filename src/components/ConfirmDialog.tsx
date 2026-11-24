import type { ReactNode } from 'react'
import { Button } from './Button'
import { Dialog } from './Dialog'

/**
 * Destructive confirmation built on `Dialog`: names the action in the confirm
 * button, sets the tone and starts focus on Cancel (via `data-autofocus`).
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  tone = 'danger',
  onConfirm,
  onClose,
  children,
  className,
}: {
  open: boolean
  title: ReactNode
  description?: ReactNode
  confirmLabel: string
  cancelLabel?: string
  tone?: 'danger' | 'primary'
  onConfirm: () => void
  onClose: () => void
  children?: ReactNode
  className?: string
}) {
  return (
    <Dialog
      open={open}
      title={title}
      description={description}
      onClose={onClose}
      size="sm"
      className={className}
      footer={
        <>
          <Button variant="quiet" data-autofocus onClick={onClose}>
            {cancelLabel}
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      {children}
    </Dialog>
  )
}
