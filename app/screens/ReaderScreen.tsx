import { ArrowLeft, ListTree } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { BookDetail } from '../../shared/books.ts'
import { Alert } from '../../src/components/Alert'
import { Button, IconButton } from '../../src/components/Button'
import { Drawer } from '../../src/components/Drawer'
import { ProgressBar } from '../../src/components/Progress'
import { ReaderSettings } from '../../src/components/ReaderSettings'
import type { ReaderSettingsValue } from '../../src/components/ReaderSettings'
import { ReaderToolbar } from '../../src/components/ReaderToolbar'
import { Spinner } from '../../src/components/Spinner'
import { TableOfContents } from '../../src/components/TableOfContents'
import type { Chapter } from '../../src/components/TableOfContents'
import { usePersistentState } from '../../src/lib/usePersistentState'
import {
  ApiError,
  bookFileUrl,
  downloadBookFile,
  getBook,
  libraryErrorMessage,
} from '../lib/api'
import { formatBytes } from '../lib/format'
import {
  createFoliateView,
  loadFoliate,
  tocLabel,
  type FoliateRelocateDetail,
  type FoliateTocItem,
  type FoliateView,
} from '../lib/reader/foliate'
import { applyReaderSettings, defaultReaderSettings, readerThemeColor } from '../lib/reader/settings'
import { useSession } from '../lib/session'

type Phase = 'loading' | 'downloading' | 'preparing' | 'ready' | 'error'

type Position = {
  fraction: number
  section: number
  sections: number
  location: number
  locations: number
}

function toChapters(items: FoliateTocItem[], depth = 0): Chapter[] {
  return items.flatMap((item) => [
    { id: item.href, title: tocLabel(item.label), depth },
    ...toChapters(item.subitems ?? [], depth + 1),
  ])
}

function readerError(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) {
    return 'This book is no longer on the server. It may have been deleted.'
  }
  return `${libraryErrorMessage(error)} The file may be damaged or use a layout the reader cannot open.`
}

export function ReaderScreen({ bookId, onClose }: { bookId: number; onClose: () => void }) {
  const { signOut } = useSession()
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<FoliateView | null>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  const [book, setBook] = useState<BookDetail | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [currentHref, setCurrentHref] = useState<string | undefined>(undefined)
  const [position, setPosition] = useState<Position | null>(null)
  const [fixedLayout, setFixedLayout] = useState(false)
  const [drawer, setDrawer] = useState<'toc' | null>(null)
  const [textSettings, setTextSettings] = usePersistentState<ReaderSettingsValue>(
    'library-reader-settings',
    defaultReaderSettings,
  )
  /* PDF/fixed-layout is a canvas: its zoom is a separate preference from text size */
  const [zoom, setZoom] = usePersistentState<number>('library-reader-zoom', 100)
  const settings = fixedLayout ? { ...textSettings, size: zoom } : textSettings

  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const fixedRef = useRef(false)
  fixedRef.current = fixedLayout

  /* open the book once per id; StrictMode's extra pass aborts the first one */
  useEffect(() => {
    const controller = new AbortController()
    let disposed = false
    let view: FoliateView | null = null

    async function start() {
      setBook(null)
      setError(null)
      setProgress(0)
      setPhase('loading')
      setChapters([])
      setCurrentHref(undefined)
      setPosition(null)
      setFixedLayout(false)
      fixedRef.current = false

      try {
        const detail = await getBook(bookId)
        if (disposed) return
        setBook(detail)
        const pdf = detail.format === 'pdf'
        setFixedLayout(pdf)
        fixedRef.current = pdf
        setPhase('downloading')

        const file = await downloadBookFile(bookId, {
          signal: controller.signal,
          onProgress: (value) => {
            if (!disposed) setProgress(value)
          },
        })
        if (disposed) return
        setPhase('preparing')

        await loadFoliate()
        if (disposed) return

        view = createFoliateView()
        viewRef.current = view
        hostRef.current?.replaceChildren(view)

        const mounted = view

        const onRelocate = (event: Event) => {
          const detail = (event as CustomEvent<FoliateRelocateDetail>).detail
          setCurrentHref(detail.tocItem?.href)
          setPosition({
            fraction: detail.fraction ?? 0,
            section: detail.section?.current ?? 0,
            sections: detail.section?.total ?? 1,
            location: detail.location?.current ?? 0,
            locations: detail.location?.total ?? 1,
          })
        }

        /* listeners must exist before `open`, or the first section's events are lost */
        mounted.addEventListener('relocate', onRelocate)
        mounted.addEventListener('load', (event) => {
          const { doc } = (event as CustomEvent<{ doc: Document }>).detail
          doc.addEventListener('keydown', (key) => {
            if (key.key === 'ArrowLeft') {
              key.preventDefault()
              void mounted.goLeft()
            } else if (key.key === 'ArrowRight') {
              key.preventDefault()
              void mounted.goRight()
            } else if (key.key === 'Escape') {
              key.preventDefault()
              closeRef.current()
            }
          })
        })

        await mounted.open(file)
        if (disposed) {
          mounted.close()
          return
        }

        const fixed = mounted.renderer?.localName === 'foliate-fxl'
        fixedRef.current = fixed
        setFixedLayout(fixed)
        applyReaderSettings(mounted, settingsRef.current, fixed)
        setChapters(toChapters(mounted.book?.toc ?? []))

        await mounted.init({ showTextStart: true })
        if (disposed) return
        setPhase('ready')
      } catch (failure) {
        if (disposed || controller.signal.aborted) return
        if (failure instanceof ApiError && failure.status === 401) {
          void signOut()
          return
        }
        setError(readerError(failure))
        setPhase('error')
      }
    }

    void start()

    return () => {
      disposed = true
      controller.abort()
      view?.close()
      viewRef.current = null
      hostRef.current?.replaceChildren()
    }
  }, [bookId, signOut])

  /* settings are applied without reopening the file */
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    applyReaderSettings(
      view,
      fixedLayout ? { ...textSettings, size: zoom } : textSettings,
      fixedLayout,
    )
  }, [textSettings, zoom, fixedLayout])

  /* window-level keys: the iframe handles its own */
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      /* a popover or dialog that handled Escape owns it */
      if (event.defaultPrevented) return
      const target = event.target as HTMLElement | null
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return

      if (event.key === 'Escape') {
        /* a drawer or dialog owns Escape while it is open */
        if (!drawer && !document.querySelector('[role="dialog"][aria-modal="true"]')) {
          closeRef.current()
        }
        return
      }
      if (drawer) return

      if (event.key === 'ArrowLeft') {
        event.preventDefault()
        void viewRef.current?.goLeft()
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        void viewRef.current?.goRight()
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [drawer])

  const ready = phase === 'ready'
  const fraction = position?.fraction ?? 0
  const counter =
    position &&
    (fixedLayout
      ? `${position.section + 1} / ${position.sections}`
      : `${Math.round(position.fraction * 100)}%`)

  const changeSettings = (next: ReaderSettingsValue) => {
    if (fixedLayout) setZoom(next.size)
    else setTextSettings(next)
  }

  const nudge = (delta: number) => {
    const min = fixedLayout ? 50 : 80
    const max = fixedLayout ? 200 : 140
    if (fixedLayout) setZoom(Math.min(max, Math.max(min, zoom + delta)))
    else setTextSettings({ ...textSettings, size: Math.min(max, Math.max(min, textSettings.size + delta)) })
  }

  const saveFile = () => {
    if (!book) return
    const link = document.createElement('a')
    link.href = bookFileUrl(book.id, true)
    link.download = book.originalName
    document.body.append(link)
    link.click()
    link.remove()
  }

  const stageBackground = fixedLayout ? undefined : readerThemeColor(settings.theme)

  return (
    <div className="flex h-dvh flex-col bg-canvas">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-line/80 bg-canvas px-1.5 sm:px-3">
        <IconButton label="Back to library" onClick={onClose}>
          <ArrowLeft size={16} aria-hidden />
        </IconButton>

        <div className="min-w-0 flex-1 px-1">
          <p className="truncate text-body font-medium leading-snug text-ink">
            {book?.title ?? 'Opening the book…'}
          </p>
          <p className="truncate font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">
            {book ? book.authors.join(', ') || 'Unknown author' : 'Library'}
          </p>
        </div>

        <IconButton
          label="Table of contents"
          onClick={() => setDrawer('toc')}
          disabled={chapters.length === 0}
        >
          <ListTree size={16} aria-hidden />
        </IconButton>

        <ReaderSettings
          value={settings}
          onChange={changeSettings}
          variant={fixedLayout ? 'pdf' : 'text'}
        />
      </header>

      <main
        className={fixedLayout ? 'relative min-h-0 flex-1 overflow-hidden bg-shell' : 'relative min-h-0 flex-1 overflow-hidden'}
        style={stageBackground ? { background: stageBackground } : undefined}
      >
        <div ref={hostRef} className="absolute inset-0" />

        {phase !== 'ready' && (
          <div className="absolute inset-0 grid place-items-center bg-canvas/95 px-6">
            {phase === 'error' ? (
              <Alert
                tone="danger"
                title="The book could not be opened"
                className="w-full max-w-panel"
                action={
                  <Button variant="secondary" onClick={onClose}>
                    Back to the library
                  </Button>
                }
              >
                {error}
              </Alert>
            ) : (
              <div className="flex w-full max-w-panel flex-col items-center gap-3 text-center">
                <Spinner label="Opening the book" />
                <p className="text-body text-ink">
                  {phase === 'loading'
                    ? 'Fetching the book details…'
                    : phase === 'downloading'
                      ? `Downloading the file${book ? ` · ${formatBytes(book.size)}` : ''}`
                      : 'Preparing the pages…'}
                </p>
                {phase === 'downloading' && <ProgressBar value={progress} className="max-w-[280px]" />}
                {phase === 'downloading' && progress > 0 && (
                  <p className="font-mono text-eyebrow uppercase tracking-widest text-ink-muted">
                    {Math.round(progress * 100)}%
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </main>

      <footer className="shrink-0 border-t border-line/80 bg-canvas px-3 py-2">
        <ProgressBar value={fraction} className="mx-auto max-w-panel" />
        <ReaderToolbar
          className="mx-auto mt-2 w-full max-w-panel"
          page={(position?.section ?? 0) + 1}
          pages={position?.sections ?? 1}
          counter={counter ?? '—'}
          unit={fixedLayout ? 'page' : 'location'}
          canPrev={ready && fraction > 0.0005}
          canNext={ready && fraction < 0.9995}
          onPrev={ready ? () => void viewRef.current?.prev() : undefined}
          onNext={ready ? () => void viewRef.current?.next() : undefined}
          onDecrease={() => nudge(-5)}
          onIncrease={() => nudge(5)}
          scaleLabel={fixedLayout ? 'page' : 'text'}
          onDownload={book ? saveFile : undefined}
          onClose={onClose}
        />
      </footer>

      <Drawer
        open={drawer === 'toc'}
        title="Contents"
        description={book?.title}
        onClose={() => setDrawer(null)}
        side="start"
      >
        <TableOfContents
          chapters={chapters}
          currentId={currentHref}
          onSelect={(id) => {
            void viewRef.current?.goTo(id)
            setDrawer(null)
          }}
        />
      </Drawer>
    </div>
  )
}
