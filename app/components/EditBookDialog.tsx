import { useEffect, useState, type FormEvent } from 'react'
import { GENRES, genreLabel } from '../../shared/books.ts'
import type { BookSummary, Genre, UpdateBookRequest } from '../../shared/books.ts'
import { Alert } from '../../src/components/Alert'
import { Button } from '../../src/components/Button'
import { Checkbox } from '../../src/components/Checkbox'
import { Dialog } from '../../src/components/Dialog'
import { TextField } from '../../src/components/TextField'
import { ApiError, libraryErrorMessage, updateBook } from '../lib/api'
import type { SnapshotBook } from '../lib/offlineStore'

/** The API refuses a longer list; the control stops at it before the request. */
const MAX_GENRES = 5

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
  book: SnapshotBook | null
  onClose: () => void
  onSaved: (book: BookSummary) => void
  onUnauthorized: () => void
}) {
  const [title, setTitle] = useState('')
  const [authors, setAuthors] = useState('')
  const [subjects, setSubjects] = useState('')
  const [genres, setGenres] = useState<Genre[]>([])
  /**
   * The patch only carries genres once the owner has touched the set. A copy of
   * the catalogue saved before genres existed reads as "none", and sending that
   * back would delete every genre the server holds (the list is a replacement).
   */
  const [genresTouched, setGenresTouched] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!book) {
      setGenres([])
      setGenresTouched(false)
      return
    }
    setTitle(book.title)
    setAuthors(book.authors.join(', '))
    setSubjects(book.subjects.join(', '))
    setGenres(book.genres ?? [])
    setGenresTouched(false)
    setError(null)
    setPending(false)
  }, [book])

  function toggleGenre(genre: Genre, checked: boolean) {
    setGenresTouched(true)
    setGenres((current) => {
      if (!checked) return current.filter((item) => item !== genre)
      if (current.includes(genre) || current.length >= MAX_GENRES) return current
      return [...current, genre]
    })
  }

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
      ...(genresTouched ? { genres } : {}),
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
      description="These are the only fields the library stores. Genres are a closed set and subjects are free text; both lists are replaced, not merged."
      onClose={onClose}
      className="max-h-full overflow-y-auto"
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

        <fieldset>
          <legend className="mb-1.5 block font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">
            Genres
          </legend>
          <p className="mb-2 text-meta leading-snug text-ink-muted">
            A closed set. A book can carry up to five, and the file subjects only suggest them.
          </p>
          <div className="grid max-h-40 grid-cols-2 gap-x-3 gap-y-2 overflow-y-auto p-1">
            {GENRES.map((genre) => {
              const checked = genres.includes(genre)
              return (
                <Checkbox
                  key={genre}
                  label={genreLabel(genre)}
                  checked={checked}
                  disabled={!checked && genres.length >= MAX_GENRES}
                  onChange={(next) => toggleGenre(genre, next)}
                />
              )
            })}
          </div>
        </fieldset>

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
