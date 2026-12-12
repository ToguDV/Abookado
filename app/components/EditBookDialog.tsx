import { useEffect, useRef, useState, type FormEvent } from 'react'
import { GENRES, genreLabel } from '../../shared/books.ts'
import type { BookDetail, BookSummary, Genre, UpdateBookRequest } from '../../shared/books.ts'
import { Alert } from '../../src/components/Alert'
import { BookCover } from '../../src/components/BookCover'
import { Button } from '../../src/components/Button'
import { Checkbox } from '../../src/components/Checkbox'
import { Dialog } from '../../src/components/Dialog'
import { TextField } from '../../src/components/TextField'
import {
  ApiError,
  coverSrcSet,
  coverUrl,
  getBook,
  libraryErrorMessage,
  removeCover,
  updateBook,
  uploadCover,
} from '../lib/api'
import { shelfBook } from '../lib/covers'
import { renderPdfCover } from '../lib/pdfCover'

/** The API refuses a longer list; the control stops at it before the request. */
const MAX_GENRES = 5

const DESCRIPTION =
  'The cover is applied as soon as you choose it. The fields below are saved together, ' +
  'and genres replace the set rather than adding to it.'

/** What the preview draws: the jacket as the server knows it, or the one just picked. */
type CoverState = { hasCover: boolean; version: number; custom: boolean }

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
  onCoverSaved,
  onUnauthorized,
}: {
  book: BookSummary | null
  onClose: () => void
  onSaved: (book: BookSummary) => void
  /** A cover is its own resource: it lands as soon as it is chosen, not on Save. */
  onCoverSaved: (book: BookDetail) => void
  onUnauthorized: () => void
}) {
  const [title, setTitle] = useState('')
  const [authors, setAuthors] = useState('')
  const [subjects, setSubjects] = useState('')
  const [genres, setGenres] = useState<Genre[]>([])
  /**
   * The patch only carries genres once the owner has touched the set, so
   * saving the other fields never rewrites the set as a side effect.
   */
  const [genresTouched, setGenresTouched] = useState(false)
  const [cover, setCover] = useState<CoverState>({ hasCover: false, version: 0, custom: false })
  const [coverPending, setCoverPending] = useState(false)
  /** Rendering page one takes a moment of its own, before any request leaves. */
  const [pagePending, setPagePending] = useState(false)
  /** The picked file, before the answer arrives: the preview must not lag behind. */
  const [preview, setPreview] = useState<string | null>(null)
  const coverInput = useRef<HTMLInputElement>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!book) {
      setGenres([])
      setGenresTouched(false)
      setCover({ hasCover: false, version: 0, custom: false })
      setPreview(null)
      setCoverPending(false)
      setPagePending(false)
      return
    }
    setTitle(book.title)
    setAuthors(book.authors.join(', '))
    setSubjects(book.subjects.join(', '))
    /* a response without the field reads as none here, and the patch only
       sends the set once it is touched, so nothing is deleted by accident */
    setGenres(book.genres ?? [])
    setGenresTouched(false)
    setCover({
      hasCover: book.hasCover,
      version: book.coverVersion,
      custom: book.coverCustom,
    })
    setPreview(null)
    setCoverPending(false)
    setPagePending(false)
    setError(null)
    setPending(false)
  }, [book])

  /* a blob URL is a handle on memory: it lives exactly as long as this preview */
  useEffect(() => {
    if (!preview) return
    return () => URL.revokeObjectURL(preview)
  }, [preview])

  /**
   * The image the owner picked is applied to whatever jacket is there now: the
   * write names the version the dialog shows, and once more against the version
   * that beat it. A background paint of a PDF's page one lands whenever its
   * render finishes, so a dialog open across that moment would otherwise refuse
   * the picture the owner just chose (ADR-0080).
   */
  async function putCover(id: number, file: File, version: number): Promise<BookDetail> {
    try {
      return await uploadCover(id, file, version)
    } catch (failure) {
      if (!(failure instanceof ApiError) || failure.status !== 409) throw failure

      const current = await getBook(id)
      return uploadCover(id, file, current.coverVersion)
    }
  }

  async function chooseCover(file: File | undefined) {
    if (!book || !file || coverPending) return

    const objectUrl = URL.createObjectURL(file)
    setPreview(objectUrl)
    setCoverPending(true)
    setError(null)

    try {
      const updated = await putCover(book.id, file, cover.version)
      setCover({
        hasCover: updated.hasCover,
        version: updated.coverVersion,
        custom: updated.coverCustom,
      })
      onCoverSaved(updated)
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        onUnauthorized()
        return
      }
      setError(libraryErrorMessage(failure))
      setPreview(null)
    } finally {
      setCoverPending(false)
    }
  }

  async function clearCover() {
    if (!book || coverPending) return

    setCoverPending(true)
    setError(null)

    try {
      const updated = await removeCover(book.id)
      setPreview(null)
      setCover({
        hasCover: updated.hasCover,
        version: updated.coverVersion,
        custom: updated.coverCustom,
      })
      onCoverSaved(updated)
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        onUnauthorized()
        return
      }
      setError(libraryErrorMessage(failure))
    } finally {
      setCoverPending(false)
    }
  }

  /**
   * A PDF's cover is page one, painted by the renderer the reader already ships
   * (ADR-0045). It lands through `chooseCover`, so the picture is uploaded,
   * previewed and announced exactly like one the owner picked by hand.
   */
  async function takeFirstPage() {
    if (!book || coverPending || pagePending) return

    setPagePending(true)
    setError(null)

    try {
      const rendered = await renderPdfCover(book)

      if (!rendered) {
        setError('The first page has nothing to draw. Choose an image instead.')
        return
      }

      await chooseCover(rendered)
    } catch (failure) {
      if (failure instanceof ApiError && failure.status === 401) {
        onUnauthorized()
        return
      }
      setError(libraryErrorMessage(failure))
    } finally {
      setPagePending(false)
    }
  }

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
      description={DESCRIPTION}
      onClose={onClose}
      className="max-h-full overflow-y-auto"
    >
      <form onSubmit={submit} className="space-y-3.5">
        {error && <Alert tone="danger">{error}</Alert>}

        {book && (
          <fieldset>
            <legend className="mb-1.5 block font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">
              Cover
            </legend>
            <div className="flex items-start gap-3.5">
              <div className="w-20 shrink-0">
                {/* a picture just picked is one object URL of one size: the
                    ladder belongs to the jacket the server holds (ADR-0053) */}
                <BookCover
                  book={shelfBook(book)}
                  coverSrc={
                    preview ?? (cover.hasCover ? coverUrl(book.id, cover.version) : undefined)
                  }
                  coverSrcSet={
                    preview === null && cover.hasCover
                      ? coverSrcSet(book.id, cover.version)
                      : undefined
                  }
                  coverSizes="80px"
                />
              </div>
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Button
                    variant="secondary"
                    onClick={() => coverInput.current?.click()}
                    disabled={coverPending}
                    className="h-9 px-3"
                  >
                    {coverPending ? 'Saving…' : cover.custom ? 'Replace image' : 'Choose image'}
                  </Button>
                  {cover.custom && (
                    <Button
                      variant="quiet"
                      onClick={() => void clearCover()}
                      disabled={coverPending}
                      className="h-9 px-3"
                    >
                      Remove image
                    </Button>
                  )}
                  {book.format === 'pdf' && (
                    <Button
                      variant="quiet"
                      onClick={() => void takeFirstPage()}
                      disabled={coverPending || pagePending}
                      className="h-9 px-3"
                    >
                      {pagePending ? 'Rendering…' : 'Use page 1'}
                    </Button>
                  )}
                </div>
                <p className="text-meta leading-snug text-ink-muted">
                  {book.format === 'pdf'
                    ? 'A PDF has no picture in the file, so page one can stand in for it. '
                    : ''}
                  PNG, JPEG, WebP or GIF. The image is cropped to the jacket shape;
                  removing it brings the file's own cover back.
                </p>
              </div>
            </div>
            <input
              ref={coverInput}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              aria-label="Choose a cover image"
              className="hidden"
              onChange={(event) => {
                void chooseCover(event.target.files?.[0])
                event.target.value = ''
              }}
            />
          </fieldset>
        )}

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
