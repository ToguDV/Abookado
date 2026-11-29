import { useEffect, useState, type FormEvent } from 'react'
import type { BookSummary, UpdateBookRequest } from '../../shared/books.ts'
import { Alert } from '../../src/components/Alert'
import { Button } from '../../src/components/Button'
import { Dialog } from '../../src/components/Dialog'
import { TextField } from '../../src/components/TextField'
import { ApiError, libraryErrorMessage, updateBook } from '../lib/api'

function splitList(value: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []

  for (const part of value.split(',')) {
    const trimmed = part.trim()
    const key = trimmed.toLowerCase()
    if (!trimmed || seen.has(key)) continue
    seen.add(key)
    result.push(trimmed)
  }

  return result
}

export function EditBookDialog({
  book,
  onClose,
  onSaved,
  onUnauthorized,
}: {
  book: BookSummary | null
  onClose: () => void
  onSaved: (book: BookSummary) => void
  onUnauthorized: () => void
}) {
  const [title, setTitle] = useState('')
  const [authors, setAuthors] = useState('')
  const [subjects, setSubjects] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!book) return
    setTitle(book.title)
    setAuthors(book.authors.join(', '))
    setSubjects(book.subjects.join(', '))
    setError(null)
    setPending(false)
  }, [book])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!book || pending) return

    const cleanTitle = title.trim()
    if (!cleanTitle) {
      setError('The title cannot be empty.')
      return
    }

    const patch: UpdateBookRequest = {
      title: cleanTitle,
      authors: splitList(authors),
      subjects: splitList(subjects),
    }

    setPending(true)
    setError(null)

    try {
      const updated = await updateBook(book.id, patch)
      onSaved(updated)
      onClose()
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        onUnauthorized()
        return
      }
      setError(libraryErrorMessage(failure))
    } finally {
      setPending(false)
    }
  }

  return (
    <Dialog
      open={Boolean(book)}
      title="Edit details"
      description="These are the only fields the library stores. Subjects are replaced, not merged."
      onClose={onClose}
    >
      <form onSubmit={submit} className="space-y-3.5">
        {error && <Alert tone="danger">{error}</Alert>}

        <TextField
          label="Title"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          autoFocus
          required
        />

        <TextField
          label="Authors"
          hint="Separate names with commas, in the order they should appear."
          value={authors}
          onChange={(event) => setAuthors(event.target.value)}
        />

        <TextField
          label="Subjects"
          hint="Comma separated. Empty removes every subject."
          value={subjects}
          onChange={(event) => setSubjects(event.target.value)}
        />

        <div className="flex items-center justify-end gap-2 pt-1">
          <Button variant="secondary" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? 'Saving…' : 'Save changes'}
          </Button>
        </div>
      </form>
    </Dialog>
  )
}
