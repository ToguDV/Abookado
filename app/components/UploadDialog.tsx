import { useCallback, useEffect, useRef, useState } from 'react'
import type { UploadBookResponse } from '../../shared/books.ts'
import { Alert } from '../../src/components/Alert'
import { Button } from '../../src/components/Button'
import { Dialog } from '../../src/components/Dialog'
import { Dropzone, type DroppedFile } from '../../src/components/Dropzone'
import { UploadRow, type UploadState } from '../../src/components/UploadRow'
import { ApiError, libraryErrorMessage, uploadBook } from '../lib/api'

type Task = {
  id: string
  name: string
  format: DroppedFile['format']
  progress: number
  state: UploadState
}

/**
 * Files go up one at a time: the server hashes and parses each one, and the
 * whole point of the progress bar is that the person can see it happening.
 */
export function UploadDialog({
  open,
  onClose,
  onImported,
  onUnauthorized,
}: {
  open: boolean
  onClose: () => void
  onImported: (result: UploadBookResponse) => void
  onUnauthorized: () => void
}) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [error, setError] = useState<string | null>(null)
  const controllers = useRef(new Map<string, AbortController>())
  const run = useRef(0)
  const chain = useRef<Promise<void>>(Promise.resolve())

  const stopEverything = useCallback(() => {
    run.current += 1
    for (const controller of controllers.current.values()) controller.abort()
    controllers.current.clear()
  }, [])

  useEffect(() => {
    if (!open) return

    setTasks([])
    setError(null)
    run.current += 1
    const token = run.current

    return () => {
      if (run.current === token) stopEverything()
    }
  }, [open, stopEverything])

  async function importFiles(files: DroppedFile[], token: number) {
    for (const file of files) {
      if (token !== run.current) return

      const id = file.id
      setTasks((current) => [
        ...current,
        { id, name: file.name, format: file.format, progress: 0, state: 'uploading' },
      ])

      const controller = new AbortController()
      controllers.current.set(id, controller)

      try {
        const result = await uploadBook(file.file, {
          signal: controller.signal,
          onProgress: (fraction) => {
            setTasks((current) =>
              current.map((task) =>
                task.id === id
                  ? { ...task, progress: Math.max(2, Math.round(fraction * 100)) }
                  : task,
              ),
            )
          },
        })

        if (token !== run.current) return
        setTasks((current) =>
          current.map((task) =>
            task.id === id ? { ...task, progress: 100, state: 'done' } : task,
          ),
        )
        onImported(result)
      } catch (failure) {
        if (controller.signal.aborted || token !== run.current) return

        if (failure instanceof ApiError && failure.status === 401) {
          onUnauthorized()
          return
        }

        setTasks((current) =>
          current.map((task) => (task.id === id ? { ...task, state: 'error' } : task)),
        )
        setError(libraryErrorMessage(failure))
      } finally {
        controllers.current.delete(id)
      }
    }
  }

  function enqueue(files: DroppedFile[]) {
    setError(null)
    const token = run.current
    chain.current = chain.current
      .then(() => importFiles(files, token))
      .catch(() => undefined)
  }

  const cancel = (id: string) => {
    controllers.current.get(id)?.abort()
    controllers.current.delete(id)
    setTasks((current) => current.filter((task) => task.id !== id))
  }

  const close = () => {
    stopEverything()
    onClose()
  }

  return (
    <Dialog
      open={open}
      title="Import books"
      description="EPUB, PDF or AZW3. The title, author and subjects come from the file when it has them."
      onClose={close}
      footer={
        <Button variant="secondary" onClick={close}>
          Done
        </Button>
      }
    >
      <div className="space-y-3">
        <Dropzone onFiles={enqueue} />

        {error && (
          <Alert tone="danger" onDismiss={() => setError(null)}>
            {error}
          </Alert>
        )}

        {tasks.length > 0 && (
          <ul className="space-y-2">
            {tasks.map((task) => (
              <li key={task.id}>
                <UploadRow
                  name={task.name}
                  format={task.format}
                  progress={task.progress}
                  state={task.state}
                  onCancel={task.state === 'uploading' ? () => cancel(task.id) : undefined}
                />
              </li>
            ))}
          </ul>
        )}

        <p className="text-caption text-ink-muted">
          Files upload one at a time. Closing this panel cancels the rest.
        </p>
      </div>
    </Dialog>
  )
}
