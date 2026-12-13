import { ArrowLeft, Highlighter, ListTree, MessageSquarePlus } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { BookDetail } from '../../shared/books.ts'
import type {
  AnnotationColor,
  CreateAnnotationRequest,
  ReaderAnnotation,
  ReadingProgress,
  SaveProgressRequest,
} from '../../shared/reader.ts'
import { Alert } from '../../src/components/Alert'
import { AnnotationsPanel } from '../../src/components/AnnotationsPanel'
import type { Annotation as PanelAnnotation } from '../../src/components/AnnotationsPanel'
import { Button, IconButton } from '../../src/components/Button'
import { Dialog } from '../../src/components/Dialog'
import { Drawer } from '../../src/components/Drawer'
import { LoginScreen } from '../../src/components/LoginScreen'
import { ProgressBar } from '../../src/components/Progress'
import { ReaderSettings } from '../../src/components/ReaderSettings'
import type { ReaderSettingsValue } from '../../src/components/ReaderSettings'
import { ReaderToolbar } from '../../src/components/ReaderToolbar'
import { Spinner } from '../../src/components/Spinner'
import { TableOfContents } from '../../src/components/TableOfContents'
import type { Chapter } from '../../src/components/TableOfContents'
import { Textarea } from '../../src/components/Textarea'
import { useToast } from '../../src/components/ToastProvider'
import palette from '../../src/lib/palette.json'
import { useFocusTrap } from '../../src/lib/useFocusTrap'
import { usePersistentState } from '../../src/lib/usePersistentState'
import {
  ApiError,
  bookFileUrl,
  createAnnotation,
  deleteAnnotation,
  downloadBookFile,
  getBook,
  getProgress,
  libraryErrorMessage,
  listAnnotations,
  saveProgress,
  updateAnnotation,
} from '../lib/api'
import { formatBytes } from '../lib/format'
import { mintId } from '../lib/ids'
import {
  chapterFractionOf,
  createFoliateView,
  loadFoliate,
  releaseFoliateView,
  tocLabel,
  type FoliateRelocateDetail,
  type FoliateSource,
  type FoliateTocItem,
  type FoliateView,
} from '../lib/reader/foliate'
import { openPdfRange } from '../lib/reader/range'
import { applyReaderSettings, defaultReaderSettings, readerThemeColor } from '../lib/reader/settings'
import {
  locatorResumeTarget,
  locatorSectionIndex,
  locateTextRange,
  locatorTotalFraction,
  parseReadiumLocator,
} from '../lib/reader/locator'
import type { LocatorResume } from '../lib/reader/locator'
import { useSession } from '../lib/session'

/**
 * `opening` is a PDF read by ranges: there is nothing to download, and no
 * honest completion fraction to show, so it is a spinner with the size until
 * the engine has a page (ADR-0033).
 */
type Phase = 'loading' | 'downloading' | 'opening' | 'preparing' | 'ready' | 'error'

type Position = {
  cfi: string
  fraction: number
  section: number
  sections: number
}

type Selection = {
  cfi: string
  excerpt: string
  /** Viewport coordinates of the selected range. */
  left: number
  top: number
  bottom: number
}

type DrawHighlight = (
  rects: Array<Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>>,
  options: { color: string },
) => SVGGElement

const HIGHLIGHT_COLORS: Record<AnnotationColor, string> = {
  moss: palette.axolotl,
  sage: palette.morning,
  sand: palette.vanilla,
  opal: palette.opal,
}

const HIGHLIGHT_ORDER: AnnotationColor[] = ['moss', 'sage', 'sand', 'opal']

const SVG_NS = 'http://www.w3.org/2000/svg'

/**
 * The engine hands `draw` a function and the rects; this is our highlight
 * painter, equivalent to `Overlayer.highlight` but without reaching into the
 * vendor module from the app bundle.
 */
function drawHighlight(
  rects: Array<Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>>,
  { color }: { color: string },
): SVGGElement {
  const group = document.createElementNS(SVG_NS, 'g') as SVGGElement
  group.setAttribute('fill', color)
  group.style.opacity = '0.32'

  for (const { left, top, width, height } of rects) {
    const rect = document.createElementNS(SVG_NS, 'rect')
    rect.setAttribute('x', String(left))
    rect.setAttribute('y', String(top))
    rect.setAttribute('width', String(width))
    rect.setAttribute('height', String(height))
    group.append(rect)
  }

  return group
}

function toChapters(items: FoliateTocItem[], depth = 0): Chapter[] {
  return items.flatMap((item) => [
    { id: item.href, title: tocLabel(item.label), depth },
    ...toChapters(item.subitems ?? [], depth + 1),
  ])
}

function shortDate(milliseconds: number): string {
  return new Intl.DateTimeFormat('en', { day: 'numeric', month: 'short' }).format(milliseconds)
}

/**
 * The engine keeps one painted overlay per raw CFI (`Overlayer.add` replaces the
 * key it is given), so annotations sharing a CFI share one slot: the newest paints.
 * Every list this is called with is newest first — the server orders it that way
 * and a create is prepended — so the first match is the newest. The id cannot
 * order anything now that it is a UUID (ADR-0037).
 */
function newestAtCfi(
  annotations: ReaderAnnotation[],
  cfi: string,
): ReaderAnnotation | undefined {
  return annotations.find(
    (annotation) => annotation.kind !== 'bookmark' && annotation.cfi === cfi,
  )
}

function readerError(error: unknown): string {
  if (error instanceof ApiError && error.code === 'network_error') {
    return 'The library cannot be reached. Reconnect and try again.'
  }
  if (error instanceof ApiError && error.status === 404) {
    return 'This book is no longer on the server. It may have been deleted.'
  }
  return `${libraryErrorMessage(error)} The file may be damaged or use a layout the reader cannot open.`
}

/** Consecutive attempts allowed for one captured position before giving up on it. */
const PROGRESS_MAX_ATTEMPTS = 3

/** A hung PUT must not hold the single-flight slot forever. */
const PROGRESS_TIMEOUT_MS = 10_000

type PendingProgress = {
  bookId: number
  progress: SaveProgressRequest
  /** Capture order; an older snapshot is never re-sent over a newer one. */
  sequence: number
  /** Failed writes for this exact position. */
  attempts: number
}

export function ReaderScreen({ bookId, onClose }: { bookId: number; onClose: () => void }) {
  const {
    signIn,
    expire,
    pending: sessionPending,
    error: sessionError,
  } = useSession()
  const { toast } = useToast()
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<FoliateView | null>(null)
  const signInRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  const selectionMenuRef = useRef<HTMLDivElement>(null)
  /* set by whoever read the selection: a settled mouse drag may hand the menu
   * focus, a finger still holding a selection handle may not */
  const selectionFocusRef = useRef(false)
  /* mirror of `selection !== null` for the frame's own key handler, which lives
   * in another document and cannot read React state: an unfocused palette
   * (touch and pen take no focus) hears its Escape there, not in this window */
  const selectionOpenRef = useRef(false)
  /* the live read of the document the palette was opened from, registered by
   * that document's listeners: a colour tapped while a touch handle is still
   * settling flushes it instead of saving the range the palette captured */
  const freshSelectionRef = useRef<(() => Selection | null) | null>(null)

  const [book, setBook] = useState<BookDetail | null>(null)
  const [phase, setPhase] = useState<Phase>('loading')
  const [progress, setProgress] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [chapters, setChapters] = useState<Chapter[]>([])
  const [currentHref, setCurrentHref] = useState<string | undefined>(undefined)
  const [position, setPosition] = useState<Position | null>(null)
  const [fixedLayout, setFixedLayout] = useState(false)
  const [drawer, setDrawer] = useState<'toc' | 'annotations' | null>(null)
  const [annotations, setAnnotations] = useState<ReaderAnnotation[]>([])
  const [selection, setSelection] = useState<Selection | null>(null)
  const [noteDraft, setNoteDraft] = useState<Selection | null>(null)
  const [editingNote, setEditingNote] = useState<ReaderAnnotation | null>(null)
  const [noteText, setNoteText] = useState('')
  /* the dialog's own notice that the row it was based on moved: it has to be
   * inside the dialog, because a toast paints under the overlay it is open in */
  const [noteConflict, setNoteConflict] = useState(false)
  const [annotationPending, setAnnotationPending] = useState(false)
  /* the server refused the cookie mid-read: the reader stays mounted and the
   * password is asked over it, because unmounting it destroys the position and
   * the note it is holding (ADR-0081) */
  const [sessionExpired, setSessionExpired] = useState(false)

  const [textSettings, setTextSettings] = usePersistentState<ReaderSettingsValue>(
    'library-reader-settings',
    defaultReaderSettings,
  )
  /* PDF/fixed-layout is a canvas: its zoom is a separate preference from text size */
  const [zoom, setZoom] = usePersistentState<number>('library-reader-zoom', 100)
  /* a stored value from before a field existed fills it from the defaults */
  const normalizedSettings = { ...defaultReaderSettings, ...textSettings }
  const settings = fixedLayout ? { ...normalizedSettings, size: zoom } : normalizedSettings

  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const fixedRef = useRef(false)
  fixedRef.current = fixedLayout
  const annotationsRef = useRef<ReaderAnnotation[]>([])
  /* locator annotation id -> the CFI its selected text was found at, so an
   * Android highlight can be painted and jumped to here (ADR-0066). */
  const locatorCfiRef = useRef<Map<string, string>>(new Map())
  /* one parsed document per spine index: a section with many Android rows is
   * loaded once, not once per row */
  const locatorDocsRef = useRef<Map<number, Promise<Document>>>(new Map())
  /* ids whose create is in flight, and the ones deleted while it was: the
   * answer must not put a deleted row back */
  const creatingRef = useRef<Set<string>>(new Set())
  const removedRef = useRef<Set<string>>(new Set())
  /* which note dialog a pending request belongs to; a late response must not
   * reset a draft the user has moved on to */
  const noteOwnerRef = useRef(0)
  /* the range the engine currently displays; bookmark identity is positional */
  const visibleRangeRef = useRef<Range | null>(null)

  const progressTimer = useRef<number | null>(null)
  const pendingProgress = useRef<PendingProgress | null>(null)
  /* the debounced path is single-flight; a keepalive flush may overlap it */
  const progressInFlight = useRef(0)
  const progressSequence = useRef(0)
  /* strictly increasing capture time, so two positions never share a stamp */
  const progressCapture = useRef(0)
  /* a failed read must never let this session overwrite the stored position */
  const progressWritable = useRef(true)
  /* the block on writing is a password, not the library: only this one is
   * lifted by signing in again (ADR-0081) */
  const progressAwaitingSession = useRef(false)
  /* the engine emits the opening position (and, for a locator progress, the
   * start before the fraction jump): neither is a capture the owner made */
  const progressArmed = useRef(false)
  const progressNotified = useRef(false)
  /* set on unmount: nothing may arm a timer once the reader is gone */
  const progressClosed = useRef(false)
  const flushRef = useRef<(keepalive?: boolean) => void>(() => {})

  /* one notice per session: `danger` for a write that will not happen, `info`
   * for one that is waiting on the device */
  const notifyProgressFailure = useCallback(
    (message: string, tone: 'danger' | 'info' = 'danger') => {
      if (progressNotified.current) return
      progressNotified.current = true
      toast({ message, tone })
    },
    [toast],
  )

  /** The door takes the screen: the reader stays mounted underneath it. */
  const expireSession = useCallback(() => {
    /* a drawer behind the prompt would keep a second focus trap running under
     * the prompt's own (ADR-0081) */
    setDrawer(null)
    setSessionExpired(true)
  }, [])

  /* one debounced slot; `flushRef` breaks the arm/flush cycle */
  const armFlush = useCallback((delay: number) => {
    if (progressClosed.current || progressTimer.current !== null) return
    progressTimer.current = window.setTimeout(() => {
      progressTimer.current = null
      flushRef.current()
    }, delay)
  }, [])

  const flushProgress = useCallback(
    (keepalive = false) => {
      if (progressTimer.current !== null) {
        window.clearTimeout(progressTimer.current)
        progressTimer.current = null
      }

      const pending = pendingProgress.current
      if (!pending || !progressWritable.current) return
      /* A close, pagehide or hidden tab must still save the newest position, so
       * a keepalive flush goes out even during a write; the server's
       * `captured_at` guard settles which of the two is the real position. */
      if (!keepalive && progressInFlight.current > 0) return
      pendingProgress.current = null
      progressInFlight.current += 1

      void saveProgress(pending.bookId, pending.progress, {
        keepalive,
        signal: AbortSignal.timeout(PROGRESS_TIMEOUT_MS),
      })
        .then(({ applied, progress: stored }) => {
          if (applied) return
          /* A refused write is an answer, not a no-op: the library kept a
           * capture this one did not outrank. When that capture sits ahead of
           * this device's clock every move here is refused until real time
           * passes it, and the reader would go on turning pages nobody's
           * shelf agrees with (ADR-0081). */
          const storedCapture = stored.capturedAt
          if (storedCapture === undefined || storedCapture <= Date.now()) return
          notifyProgressFailure(
            'Your device clock is behind the library, so this position is not being saved.',
          )
        })
        .catch((failure: unknown) => {
          if (failure instanceof ApiError && failure.status === 401) {
            /* the cookie died mid-write: keep the position it was sending and
             * ask for the password instead of tearing the reader down, because
             * closing the reader is what would throw it away (ADR-0081) */
            if (
              !pendingProgress.current ||
              pendingProgress.current.sequence < pending.sequence
            ) {
              pendingProgress.current = pending
            }
            progressWritable.current = false
            progressAwaitingSession.current = true
            expireSession()
            return
          }

          /* a rejected body or a deleted book cannot succeed on a retry */
          const permanent =
            failure instanceof ApiError && (failure.status === 400 || failure.status === 404)
          pending.attempts += 1
          const retry = !permanent && pending.attempts < PROGRESS_MAX_ATTEMPTS

          if (retry) {
            /* only while it is still the newest position captured; a stale
             * snapshot stays dropped instead of resurrecting an older one */
            if (!pendingProgress.current && pending.sequence === progressSequence.current) {
              pendingProgress.current = pending
              armFlush(900)
            }
            return
          }

          if (permanent) progressWritable.current = false
          notifyProgressFailure('Your reading position is not being saved.')
        })
        .finally(() => {
          progressInFlight.current -= 1
          /* a newer position queued while writes were in flight goes next */
          if (progressInFlight.current === 0 && pendingProgress.current) armFlush(0)
        })
    },
    [armFlush, notifyProgressFailure, expireSession],
  )

  useEffect(() => {
    flushRef.current = flushProgress
  }, [flushProgress])

  /**
   * The password is the only thing a `401` took: the retained position goes out
   * again as soon as a credential is behind it (ADR-0081).
   */
  const resumeAfterSignIn = useCallback(
    async (username: string, password: string) => {
      const signedIn = await signIn(username, password)
      if (!signedIn) return

      /* only a session block is lifted here: a write disabled by a failed read
       * or a permanent refusal stays disabled for this session */
      if (progressAwaitingSession.current) {
        progressAwaitingSession.current = false
        progressWritable.current = true
      }
      progressNotified.current = false
      setSessionExpired(false)
      flushProgress()
    },
    [signIn, flushProgress],
  )

  const queueProgress = useCallback(
    (id: number, next: SaveProgressRequest) => {
      if (!progressWritable.current) return
      progressSequence.current += 1
      /* the server refuses a capture time it has already seen, so equal stamps
       * would drop a newer position when the clock has not moved */
      progressCapture.current = Math.max(Date.now(), progressCapture.current + 1)
      pendingProgress.current = {
        bookId: id,
        progress: { ...next, updatedAt: progressCapture.current },
        sequence: progressSequence.current,
        attempts: 0,
      }
      armFlush(900)
    },
    [armFlush],
  )

  const closeReader = useCallback(() => {
    flushProgress(true)
    onClose()
  }, [flushProgress, onClose])
  closeRef.current = closeReader

  /* open the book once per id; StrictMode's extra pass aborts the first one */
  useEffect(() => {
    const controller = new AbortController()
    let disposed = false
    let view: FoliateView | null = null

    const teardown = () => {
      disposed = true
      controller.abort()
      viewRef.current = null
      if (view) releaseFoliateView(view)
      hostRef.current?.replaceChildren()
    }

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
      setSelection(null)
      selectionOpenRef.current = false
      freshSelectionRef.current = null
      setNoteDraft(null)
      setEditingNote(null)
      setSessionExpired(false)
      annotationsRef.current = []
      locatorCfiRef.current.clear()
      locatorDocsRef.current.clear()
      visibleRangeRef.current = null
      setAnnotations([])
      progressWritable.current = true
      progressAwaitingSession.current = false
      progressArmed.current = false
      progressNotified.current = false

      try {
        /* A failed read is not "no saved position": opening at the text start
         * and saving it would overwrite the position that is actually stored. */
        const loadProgress = async (): Promise<ReadingProgress | null> => {
          try {
            return await getProgress(bookId)
          } catch (failure) {
            if (failure instanceof ApiError && failure.status === 401) throw failure
            if (!disposed) {
              progressWritable.current = false
              notifyProgressFailure(
                'Your reading position could not be loaded, so it will not be saved this session.',
              )
            }
            return null
          }
        }

        /* Two position dialects share this shelf: the web reader writes CFIs
         * (`dialect: 'cfi'`, the default), Android writes Readium locators
         * (`dialect: 'locator'`). A locator is not a CFI, so it is never
         * painted here (the engine would fail on it), but it is listed and it
         * can be jumped to by its whole-book fraction — the rows are on the
         * server either way (ADR-0066). */
        const loadAnnotations = async (): Promise<ReaderAnnotation[]> => {
          return listAnnotations(bookId)
        }

        const [detail, savedProgress, savedAnnotations] = await Promise.all([
          getBook(bookId),
          loadProgress(),
          loadAnnotations(),
        ])
        if (disposed) return

        setBook(detail)
        const pdf = detail.format === 'pdf'
        setFixedLayout(pdf)
        fixedRef.current = pdf
        annotationsRef.current = savedAnnotations
        setAnnotations(savedAnnotations)

        /* A PDF is fetched by ranges, because pdf.js only wants the pages it
         * shows (ADR-0033). Everything else — an EPUB's zip directory sits at
         * the end of the file — is still fetched whole (ADR-0014), as an
         * authenticated download the engine reads as a `File`. */
        let file: FoliateSource

        if (pdf) {
          setPhase('opening')
          file = await openPdfRange(bookId, detail.size, { signal: controller.signal })
        } else {
          setPhase('downloading')
          file = await downloadBookFile(bookId, {
            signal: controller.signal,
            onProgress: (value) => {
              if (!disposed) setProgress(value)
            },
          })
        }

        if (disposed) return
        setPhase('preparing')

        await loadFoliate()
        if (disposed) return

        view = createFoliateView()
        viewRef.current = view
        hostRef.current?.replaceChildren(view)

        const mounted = view

        /* Page identity for the selection paths. The vendored paginator answers
         * a `touchend` with a `snap()` relocate (scheduled in a frame, which on
         * WebKit can land after the reader's own touch read): when the snap
         * lands back on the page the finger left, the visible range — and so
         * its CFI — is unchanged, and that relocate must not tear down the
         * palette the touch just opened. A relocate whose CFI moved is a real
         * page or section turn: it bumps the generation, clears the palette,
         * and every read scheduled before it aborts instead of reopening the
         * palette with the previous page's range (ADR-0057). The CFI is the
         * identity, not the fraction: a reflow moves the fraction while the
         * page on screen stays the page on screen. */
        let selectionGeneration = 0
        let lastPageIdentity: string | null = null

        const onRelocate = (event: Event) => {
          const detail = (event as CustomEvent<FoliateRelocateDetail>).detail
          const section = detail.section?.current ?? 0

          /* PDF and fixed-layout positions are page indices: progress and the
           * bookmark keep the base page CFI, while a highlight or a note keeps
           * the range it was selected from (ADR-0034). */
          const cfi = fixedRef.current ? mounted.getCFI(section) : detail.cfi
          visibleRangeRef.current = detail.range ?? null

          const pageIdentity = `${section}\n${cfi}`
          const pageChanged = lastPageIdentity !== null && lastPageIdentity !== pageIdentity
          lastPageIdentity = pageIdentity

          setCurrentHref(detail.tocItem?.href)
          if (pageChanged) {
            selectionGeneration += 1
            selectionOpenRef.current = false
            freshSelectionRef.current = null
            setSelection(null)
          }
          setPosition({
            cfi,
            fraction: detail.fraction ?? 0,
            section,
            sections: detail.section?.total ?? 1,
          })

          /* the opening relocate and the resume's own relocate are not a
           * position the owner moved to; writing one with a fresh capture is
           * how a reader overwrites the other device's newer row */
          if (progressArmed.current) {
            /* the chapter's resource as foliate names it, relative to the zip
             * root. `section` is a derived ordinal on the phone, so a spine
             * item its positions list does not report shifts it; the href names
             * the chapter with no number at all (ADR-0087). A PDF's sections
             * are numbered pages, and it has no chapter resource to name. */
            const href = mounted.book?.sections[section]?.id
            /* The place inside that chapter, on the scale the phone measures the
             * same way (ADR-0089). A PDF's `section` is already the page, and
             * the fixed-layout renderer offers no page grid to be a fraction
             * of, so neither writes one. */
            const chapterFraction = fixedRef.current ? undefined : chapterFractionOf(mounted)
            queueProgress(bookId, {
              cfi,
              fraction: detail.fraction ?? 0,
              section,
              ...(typeof href === 'string' && href.length > 0 ? { href } : {}),
              ...(chapterFraction !== undefined ? { chapterFraction } : {}),
            })
          }
        }

        const onLoad = (event: Event) => {
          const { doc, index } = (event as CustomEvent<{ doc: Document; index: number }>).detail

          /* A drag ends in `mouseup`, and a phone's long press never does: the
           * word is selected by the browser and announced through
           * `selectionchange` alone. Tracking the touch is what lets both
           * paths read the same selection, and what keeps a touch from taking
           * the focus a mouse gets. */
          let touchSelecting = false
          /* whether a finger (or pen) is down right now: a handle drag keeps
             it set, and while it is set no palette read may open the palette
             over the moving handle — the read on lift opens it instead */
          let touchActive = false
          let settle: number | undefined

          /* The selection as the document holds it now, computed without
           * touching palette state: the scheduled reads open the palette from
           * it, and a palette tap flushes it (see `freshSelectionRef`). */
          const computeSelection = (): Selection | null => {
            const selected = doc.getSelection()
            if (!selected || selected.isCollapsed || selected.rangeCount === 0) return null

            const range = selected.getRangeAt(0)
            const excerpt = selected.toString().replace(/\s+/g, ' ').trim().slice(0, 4000)
            if (excerpt.length < 2) return null

            let cfi: string
            try {
              cfi = mounted.getCFI(index, range)
            } catch {
              return null
            }

            const rect = range.getBoundingClientRect()
            const frame = doc.defaultView?.frameElement as HTMLElement | null
            const frameRect = frame?.getBoundingClientRect()

            /* A range rect is in the frame document's own pixels, and a
             * pre-paginated EPUB's iframe carries `transform: scale(zoom)` in
             * this window — `fixed-layout.js` sizes it at the unscaled page
             * size with `transformOrigin: 'top left'`, so the rect has to be
             * scaled before it lands here. The bounding rect is the
             * transformed box and `offsetWidth` the untransformed one, so
             * their ratio is that scale, read live: a zoom changed while the
             * palette is open is picked up by the next read. A PDF iframe is
             * sized by pdf.js instead (`onZoom`, transform `none`), so its
             * ratio is 1 and it maps exactly as before, as does the
             * paginator's untransformed frame. */
            const scaleX =
              frame && frameRect && frame.offsetWidth > 0
                ? frameRect.width / frame.offsetWidth
                : 1
            const scaleY =
              frame && frameRect && frame.offsetHeight > 0
                ? frameRect.height / frame.offsetHeight
                : 1

            return {
              cfi,
              excerpt,
              left: (frameRect?.left ?? 0) + (rect.left + rect.width / 2) * scaleX,
              top: (frameRect?.top ?? 0) + rect.top * scaleY,
              bottom: (frameRect?.top ?? 0) + rect.bottom * scaleY,
            }
          }

          const readSelection = (focus: boolean) => {
            const current = computeSelection()
            if (!current) return
            selectionFocusRef.current = focus
            selectionOpenRef.current = true
            setSelection(current)
          }

          /* Every scheduled read goes through here — the mouseup and touchend
           * reads at 10 ms and the selectionchange debounce at 250 ms — so each
           * one is generation-checked the same way: a page turn between
           * scheduling and firing aborts it, and so does this document's frame
           * leaving the page, because the range it would read is no longer the
           * one on screen. */
          const scheduleRead = (focus: boolean, delay: number) => {
            window.clearTimeout(settle)
            const generation = selectionGeneration
            settle = window.setTimeout(() => {
              settle = undefined
              if (generation !== selectionGeneration) return
              /* a finger still down is mid-drag: the settle read stands down
                 and the lift's own read opens the palette at the final range */
              if (touchActive) return
              const frame = doc.defaultView?.frameElement as HTMLElement | null | undefined
              if (frame && !frame.isConnected) return
              readSelection(focus)
            }, delay)
          }

          /* Registering here, on the event itself, is what lets a palette tap
           * read this document live: the flush also drops the pending debounce,
           * so a settle read cannot reopen the palette over the annotation the
           * tap is saving. */
          const rememberFreshReader = () => {
            freshSelectionRef.current = () => {
              window.clearTimeout(settle)
              settle = undefined
              return computeSelection()
            }
          }

          /* A new gesture supersedes whatever the last one scheduled: without
           * cancelling it, a pending settle read would reopen the palette the
           * pointerdown just dismissed. */
          const clearSelection = () => {
            window.clearTimeout(settle)
            settle = undefined
            selectionOpenRef.current = false
            setSelection(null)
          }

          doc.addEventListener('keydown', (key) => {
            if (key.key === 'ArrowLeft') {
              key.preventDefault()
              void mounted.goLeft()
            } else if (key.key === 'ArrowRight') {
              key.preventDefault()
              void mounted.goRight()
            } else if (key.key === 'Escape') {
              key.preventDefault()
              /* An unfocused palette (touch and pen take no focus) hears Escape
               * only here: the parent window's dismissal never sees a keydown
               * in this document. With a palette open the first Escape closes
               * it and the reader stays; with none open Escape leaves the
               * reader, exactly as before. `stopPropagation` keeps the frame's
               * own handlers from acting twice on the same press. */
              if (selectionOpenRef.current) {
                key.stopPropagation()
                clearSelection()
              } else {
                closeRef.current()
              }
            }
          })

          /* The palette is a portal in this window and the text lives in the
           * frame's, so a click in the book never reaches the document-level
           * dismissal: without this the menu stayed over the page it was opened
           * from, and nothing but Escape or a page turn took it away. A
           * pointerdown starts a new drag, whose selection reopens it on
           * mouseup — and on a phone, where neither mouse event is promised,
           * it is the tap on the page that closes it. */
          doc.addEventListener('pointerdown', (event) => {
            touchSelecting = (event as PointerEvent).pointerType !== 'mouse'
            touchActive = touchSelecting
            clearSelection()
          })
          /* a frame in an older WebKit has no pointer events to trust */
          doc.addEventListener('touchstart', () => {
            touchSelecting = true
            touchActive = true
            clearSelection()
          }, { passive: true })
          doc.addEventListener('mousedown', clearSelection)

          doc.addEventListener('mouseup', () => {
            /* a touch has its own path below, and takes no focus */
            if (touchSelecting) return
            rememberFreshReader()
            /* the selection is final after the mouseup has bubbled */
            scheduleRead(true, 10)
          })

          doc.addEventListener('touchend', () => {
            touchActive = false
            rememberFreshReader()
            /* the selection is final after the finger has left */
            scheduleRead(false, 10)
          })

          /* a pen has no touchend: its lift is the pointerup, and a cancelled
             gesture (the browser took the touch for a scroll) still ends the
             drag, so the palette reads on the same terms at any of them */
          const onPointerLift = (event: PointerEvent) => {
            if (event.pointerType === 'mouse') return
            touchActive = false
            rememberFreshReader()
            scheduleRead(false, 10)
          }
          doc.addEventListener('pointerup', onPointerLift)
          doc.addEventListener('pointercancel', onPointerLift)
          doc.addEventListener('touchcancel', () => {
            touchActive = false
            rememberFreshReader()
            scheduleRead(false, 10)
          })

          doc.addEventListener('selectionchange', () => {
            if (!touchSelecting) return
            rememberFreshReader()
            /* while the finger is down the handle is moving: the palette
             * leaves with it at once and returns at the final range on lift.
             * A selectionchange after the lift (the browser settling late)
             * keeps the palette up, and a colour tap still flushes it live */
            if (touchActive) {
              selectionOpenRef.current = false
              setSelection(null)
            }
            /* moving a handle fires a burst: the palette follows the last one,
             * and waits for it, without taking the selection out of the hand */
            scheduleRead(false, 250)
          })
        }

        /* listeners must exist before `open`, or the first section's events are lost */
        mounted.addEventListener('relocate', onRelocate)
        mounted.addEventListener('load', onLoad)

        mounted.addEventListener('create-overlay', (event) => {
          const { index } = (event as CustomEvent<{ index: number }>).detail
          /* one paint per CFI, so replay oldest first and let the newest of two
           * annotations on the same passage land in the slot last. The list is
           * newest first, so walking it backwards is oldest first */
          const paintable = annotationsRef.current
            .filter(
              (annotation) => annotation.kind !== 'bookmark' && annotation.dialect !== 'locator',
            )
            .reverse()

          for (const annotation of paintable) {
            /* the engine destructures the anchor it resolves, so a CFI that no
             * longer resolves would reject `addAnnotation`: skip those */
            let target: number | undefined
            try {
              target = mounted.resolveNavigation(annotation.cfi)?.index
            } catch {
              target = undefined
            }
            if (target !== index) continue
            void mounted
              .addAnnotation({ value: annotation.cfi, ...annotation })
              .catch(() => undefined)
          }

          /* Android rows are locators: find their selected text in this
           * section, then paint the CFI that text resolves to. A row whose
           * text is not here is simply not this section's to paint. */
          const sectionIds = mounted.book?.sections.map((section) => String(section.id)) ?? []
          for (const annotation of annotationsRef.current) {
            if (annotation.kind === 'bookmark' || annotation.dialect !== 'locator') continue
            const locator = parseReadiumLocator(annotation.cfi)
            if (!locator) continue
            if (locatorSectionIndex(sectionIds, locator.href) !== index) continue

            void locatorCfi(annotation).then((cfi) => {
              if (!cfi) return
              /* the row may have been deleted while its text was being found */
              if (!annotationsRef.current.some((row) => row.id === annotation.id)) return
              let target: number | undefined
              try {
                target = mounted.resolveNavigation(cfi)?.index
              } catch {
                target = undefined
              }
              if (target !== index) return
              void mounted
                .addAnnotation({ value: cfi, ...annotation })
                .catch(() => undefined)
            })
          }
        })

        mounted.addEventListener('draw-annotation', (event) => {
          const { draw, annotation } = (
            event as CustomEvent<{
              draw: (func: DrawHighlight, options: { color: string }) => void
              annotation: { kind: string; color: AnnotationColor }
            }>
          ).detail

          if (annotation.kind === 'bookmark') return
          const color = HIGHLIGHT_COLORS[annotation.color] ?? palette.axolotl
          draw(drawHighlight, { color })
        })

        mounted.addEventListener('show-annotation', () => setDrawer('annotations'))

        await mounted.open(file)
        /* the book exists now even if the reader closed while it was made */
        if (disposed) {
          releaseFoliateView(mounted)
          return
        }

        const fixed = mounted.renderer?.localName === 'foliate-fxl'
        fixedRef.current = fixed
        setFixedLayout(fixed)
        applyReaderSettings(mounted, settingsRef.current, fixed)
        setChapters(toChapters(mounted.book?.toc ?? []))

        /* A saved CFI is only valid inside this book; resolve before trusting it.
         * A locator progress carries no CFI to resolve, and its whole-book
         * fraction is another engine's measurement: it reopens on the chapter
         * its own locator names, placed by that locator's own progression
         * (ADR-0086). */
        let lastLocation: string | undefined
        if (savedProgress?.cfi && savedProgress.dialect !== 'locator') {
          try {
            if (mounted.resolveNavigation(savedProgress.cfi)) lastLocation = savedProgress.cfi
          } catch {
            lastLocation = undefined
          }
        }

        let locatorTarget: LocatorResume | null = null
        if (savedProgress?.dialect === 'locator') {
          const locator = parseReadiumLocator(savedProgress.cfi)
          const ids = mounted.book?.sections.map((section) => String(section.id)) ?? []
          if (locator) {
            locatorTarget = locatorResumeTarget(
              locator,
              ids,
              savedProgress.section,
              savedProgress.chapterFraction,
            )
          }
        }

        await mounted.init({
          lastLocation,
          showTextStart: !lastLocation,
        })
        if (!disposed && locatorTarget && mounted.renderer) {
          /* the call `view.js` makes for a `{ index, anchor }` target: the
           * locator's chapter, then the place inside it. `goToFraction` is
           * the fallback only — its number was computed on the other engine's
           * scale, so it names a chapter one or two away (ADR-0084) */
          await mounted.renderer.goTo(locatorTarget)
        } else if (
          !disposed &&
          savedProgress?.dialect === 'locator' &&
          savedProgress.fraction > 0
        ) {
          await mounted.goToFraction(savedProgress.fraction)
        }
        if (disposed) {
          releaseFoliateView(mounted)
          return
        }
        /* the resume has landed; a relocate from here on is a real move */
        progressArmed.current = true
        setPhase('ready')
      } catch (failure) {
        if (disposed || controller.signal.aborted) {
          if (view) releaseFoliateView(view)
          return
        }
        if (failure instanceof ApiError && failure.status === 401) {
          /* nothing has been shown yet, so there is nothing to keep: the door
           * can take the screen over (ADR-0081) */
          expire()
          return
        }
        setError(readerError(failure))
        setPhase('error')
      }
    }

    void start()

    return () => {
      teardown()
    }
  }, [bookId, expire, notifyProgressFailure, queueProgress])

  /* flush the last page on unload and on the way out */
  useEffect(() => {
    const onPageHide = () => flushProgress(true)
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushProgress(true)
    }

    window.addEventListener('pagehide', onPageHide)
    document.addEventListener('visibilitychange', onVisibility)
    progressClosed.current = false

    return () => {
      window.removeEventListener('pagehide', onPageHide)
      document.removeEventListener('visibilitychange', onVisibility)
      flushProgress(true)
      /* the keepalive write is out; nothing may re-arm after this */
      progressClosed.current = true
      if (progressTimer.current !== null) {
        window.clearTimeout(progressTimer.current)
        progressTimer.current = null
      }
    }
  }, [flushProgress])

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

  /* keep the frame's key handler in step with clears that happen in this
   * window (a save, the note dialog, the dismissal below); the frame's own
   * paths set the ref synchronously, before the state commit lands */
  useEffect(() => {
    selectionOpenRef.current = selection !== null
  }, [selection])

  /* keep the selection menu dismissible, and focused when a mouse left it */
  useEffect(() => {
    if (!selection) return
    const menu = selectionMenuRef.current
    if (selectionFocusRef.current) {
      selectionFocusRef.current = false
      menu?.querySelector<HTMLButtonElement>('button')?.focus()
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setSelection(null)
    }
    const onPointerDown = (event: MouseEvent) => {
      if (menu?.contains(event.target as Node)) return
      setSelection(null)
    }

    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('mousedown', onPointerDown)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('mousedown', onPointerDown)
    }
  }, [selection])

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
      if (drawer || selection) return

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
  }, [drawer, selection])

  /* the sign-in prompt keeps Tab inside itself and never closes on Escape: a
   * stray key must not leave the reader without a way to save (ADR-0081) */
  useFocusTrap(signInRef, sessionExpired, undefined, false)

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
    else {
      setTextSettings({
        ...textSettings,
        size: Math.min(max, Math.max(min, textSettings.size + delta)),
      })
    }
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

  function reportAnnotationError(failure: unknown, message: string) {
    if (failure instanceof ApiError && failure.status === 401) {
      /* The dialog keeps its text and the reader keeps its page: asking for the
       * password over them is what lets the owner press Save again (ADR-0081). */
      expireSession()
      return
    }
    toast({ message, tone: 'danger' })
  }

  /** Put a row in the list and paint it; the id is the one the server stores. */
  function showAnnotation(annotation: ReaderAnnotation) {
    const next = [annotation, ...annotationsRef.current]
    annotationsRef.current = next
    setAnnotations(next)

    const view = viewRef.current
    if (
      view &&
      annotation.kind !== 'bookmark' &&
      annotation.dialect !== 'locator' &&
      cfiResolves(annotation.cfi)
    ) {
      /* replaces the slot, so this annotation is the one painted */
      void view.addAnnotation({ value: annotation.cfi, ...annotation }).catch(() => undefined)
    }
  }

  /** Take a row back out and let the survivor of its CFI paint again. */
  function hideAnnotation(annotation: ReaderAnnotation) {
    const next = annotationsRef.current.filter((item) => item.id !== annotation.id)
    annotationsRef.current = next
    setAnnotations(next)

    /* a locator is painted through a CFI this reader derived from its text;
     * remove that paint unless another mapped row still points at it */
    if (annotation.dialect === 'locator') {
      const mapped = locatorCfiRef.current.get(annotation.id)
      locatorCfiRef.current.delete(annotation.id)
      if (mapped !== undefined) {
        const shared = [...locatorCfiRef.current.values()].includes(mapped)
        if (!shared) {
          void viewRef.current?.deleteAnnotation({ value: mapped }).catch(() => undefined)
        }
      }
      return
    }

    if (annotation.kind !== 'bookmark') repaintCfi(annotation.cfi)
  }

  /** The library does not have the row any more, so it leaves the screen. */
  function dropAnnotation(annotation: ReaderAnnotation) {
    hideAnnotation(annotation)
  }

  /** Does a CFI still resolve to a position? `resolveNavigation` is not an
   * oracle: `resolveHref` answers `null` for a miss and `resolveCFI` answers
   * index -1 once the spine item is gone, so `undefined` alone is not enough.
   * The engine destructures the anchor it resolves and throws when it cannot
   * use it, so nothing is passed on unless this holds. */
  function cfiResolves(cfi: string): boolean {
    const view = viewRef.current?.book ? viewRef.current : null
    if (!view) return false
    try {
      const resolved = view.resolveNavigation(cfi)
      return resolved != null && resolved.index >= 0
    } catch {
      return false
    }
  }

  /**
   * The CFI an Android locator names, found by the selected text in its own
   * section. Cached: `create-overlay` asks once per section paint, and a jump
   * from the panel asks for the same answer. `null` is an honest miss — the
   * text moved or the resource is gone — and the row is listed, not painted.
   */
  async function locatorCfi(annotation: ReaderAnnotation): Promise<string | null> {
    const cached = locatorCfiRef.current.get(annotation.id)
    if (cached !== undefined) return cached

    const view = viewRef.current?.book ? viewRef.current : null
    if (!view?.book) return null
    const locator = parseReadiumLocator(annotation.cfi)
    if (!locator?.text?.highlight) return null

    const index = locatorSectionIndex(
      view.book.sections.map((section) => String(section.id)),
      locator.href,
    )
    if (index < 0) return null
    const section = view.book.sections[index]
    if (!section?.createDocument) return null

    try {
      let pending = locatorDocsRef.current.get(index)
      if (!pending) {
        pending = section.createDocument()
        locatorDocsRef.current.set(index, pending)
      }
      const doc = await pending.catch((failure: unknown) => {
        locatorDocsRef.current.delete(index)
        throw failure
      })
      const range = locateTextRange(doc, locator)
      if (!range) return null
      const cfi = view.getCFI(index, range)
      locatorCfiRef.current.set(annotation.id, cfi)
      return cfi
    } catch {
      return null
    }
  }

  /** The anchor of a CFI as a `Range` in `doc`, when the engine offers one. */
  function cfiRange(cfi: string, doc: Document): Range | undefined {
    const view = viewRef.current?.book ? viewRef.current : null
    if (!view) return undefined
    try {
      const resolved = view.resolveNavigation(cfi)
      if (!resolved || resolved.index < 0) return undefined
      const anchor = resolved.anchor
      if (typeof anchor !== 'function') return undefined
      const anchored = anchor(doc) as Range | null
      return anchored?.startContainer ? anchored : undefined
    } catch {
      return undefined
    }
  }

  /**
   * Is this bookmark the page on screen? A page CFI carries the layout of the
   * visible range, so text size, margins or width replace it: compare position,
   * never the string.
   */
  function bookmarkOnCurrentPage(annotation: ReaderAnnotation): boolean {
    if (!ready || !position) return false
    /* an Android bookmark is a locator, not a CFI: it is listed, never a page
     * marker in this engine */
    if (annotation.dialect === 'locator') return false
    /* fixed layout: the CFI *is* the base page CFI, so compare it verbatim */
    if (fixedLayout) return annotation.cfi === position.cfi

    let index: number | undefined
    try {
      index = viewRef.current?.resolveNavigation(annotation.cfi)?.index
    } catch {
      index = undefined
    }
    if (index === undefined || index < 0 || index !== position.section) return false

    /* `relocate` always ships the range it painted (`#afterScroll`), and it is
     * the event that sets `position`, so this only misses before the first one;
     * an unknown range never marks a page */
    const range = visibleRangeRef.current
    const doc = range?.startContainer.ownerDocument ?? null
    if (!range || !doc) return false
    const anchored = cfiRange(annotation.cfi, doc)
    if (!anchored) return false

    const start = anchored.startContainer
    const offset = anchored.startOffset
    try {
      /* Compare points, not strings: `comparePoint` is 0 for a point at or after
       * the range start and at or before its end, so the end has to be excluded
       * by hand — the paginator gives page N's end offset and page N+1's start
       * offset the same boundary point in a straddling text node, and that point
       * belongs to page N+1. Containment is therefore half-open [start, end): a
       * bookmark starting exactly at the range start is inside, exactly at the
       * range end is not. */
      if (range.comparePoint(start, offset) !== 0) return false
      const end = doc.createRange()
      end.setStart(range.endContainer, range.endOffset)
      end.collapse(true)
      return end.comparePoint(start, offset) === -1
    } catch {
      return false
    }
  }

  /** Put the newest survivor of a shared CFI back into the engine's one slot. */
  function repaintCfi(cfi: string) {
    const view = viewRef.current
    if (!view) return
    const survivor = newestAtCfi(annotationsRef.current, cfi)
    /* the engine's async body throws on a CFI it cannot use, and the caller does
     * not await: every paint call carries its own catch */
    if (survivor && survivor.dialect !== 'locator' && cfiResolves(survivor.cfi)) {
      void view
        .addAnnotation({ value: survivor.cfi, ...survivor })
        .catch(() => undefined)
      return
    }
    if (cfiResolves(cfi)) {
      void view.deleteAnnotation({ value: cfi }).catch(() => undefined)
    }
  }

  /**
   * The row exists before the request does: its id is minted here, and the
   * server stores that id rather than minting its own (ADR-0037).
   */
  async function saveAnnotation(input: CreateAnnotationRequest) {
    if (annotationPending) return
    /* a new bookmark always marks the page on screen, so the page test that
     * decides the toolbar state also decides whether this card is a duplicate */
    if (
      input.kind === 'bookmark' &&
      annotationsRef.current.some(
        (item) => item.kind === 'bookmark' && bookmarkOnCurrentPage(item),
      )
    ) {
      return
    }

    const capturedAt = Date.now()
    const draft: ReaderAnnotation = {
      id: mintId(),
      bookId,
      kind: input.kind,
      cfi: input.cfi,
      excerpt: input.excerpt ?? null,
      note: input.note ?? null,
      color: input.color ?? 'moss',
      createdAt: capturedAt,
      updatedAt: capturedAt,
    }
    /* a note request belongs to the dialog that started it */
    const owner = input.kind === 'note' ? noteOwnerRef.current : null

    showAnnotation(draft)
    creatingRef.current.add(draft.id)
    setAnnotationPending(true)

    try {
      const created = await createAnnotation(bookId, {
        ...input,
        id: draft.id,
        createdAt: capturedAt,
      })
      if (removedRef.current.delete(created.id)) {
        /* deleted before the answer arrived: take the row back out of the
         * library, because nothing on screen mentions it any more. A failure
         * here is a deletion undone on the server, so the row comes back
         * instead of disappearing without a word (ADR-0081). */
        try {
          await deleteAnnotation(bookId, created.id, {
            deletedAt: Math.max(Date.now(), created.createdAt + 1),
          })
        } catch (failure) {
          showAnnotation(created)
          reportAnnotationError(
            failure,
            'The removal did not reach the library. Remove the annotation again.',
          )
        }
        return
      }

      /* the server's clock replaces the guess; the id is already the same */
      const settled = annotationsRef.current.map((item) =>
        item.id === created.id ? created : item,
      )
      annotationsRef.current = settled
      setAnnotations(settled)

      if (owner !== null && noteOwnerRef.current !== owner) return
      /* the selection ended at the tap that saved it, not here (ADR-0088);
       * only a note's draft belongs to this answer */
      if (owner !== null) {
        setNoteDraft(null)
        setNoteText('')
      }
    } catch (failure) {
      /* deleted while the request was out: nothing to keep */
      if (removedRef.current.has(draft.id)) return

      /* a delete recorded on another device is newer than this create: the
       * annotation is not this device's to keep any more (ADR-0040) */
      if (failure instanceof ApiError && failure.status === 409) {
        dropAnnotation(draft)
        toast({
          message: 'This annotation was removed on another device.',
          tone: 'info',
        })
        return
      }
      hideAnnotation(draft)
      reportAnnotationError(failure, 'The annotation could not be saved. Try again.')
    } finally {
      creatingRef.current.delete(draft.id)
      removedRef.current.delete(draft.id)
      setAnnotationPending(false)
    }
  }

  async function saveEditedNote() {
    if (!editingNote || annotationPending) return
    const target = editingNote
    const note = noteText.trim()
    if (note === (target.note ?? '').trim()) return

    const owner = noteOwnerRef.current
    setAnnotationPending(true)
    try {
      /* The capture dates this save and orders it against another device's;
       * the base is the row version the editor was opened with, so a draft
       * written before a change another device made is refused instead of
       * outranking it with a later save clock (ADR-0078). */
      const { annotation: updated, applied } = await updateAnnotation(bookId, target.id, {
        note,
        updatedAt: Date.now(),
        baseUpdatedAt: target.updatedAt,
      })
      const next = annotationsRef.current.map((item) =>
        item.id === updated.id ? updated : item,
      )
      annotationsRef.current = next
      setAnnotations(next)
      if (noteOwnerRef.current !== owner) return
      /* The stored row is the one now in the list: either this edit or the
       * version that outranked it. Say which, or the dialog would look like it
       * saved text the library never took. */
      if (!applied) {
        /* Adopt the kept row as the base of the next attempt and leave the
         * typed text where it is: nothing the owner wrote is thrown away, and
         * a second Save is based on what the library actually holds. The
         * notice lives in the dialog: a toast would paint under it. */
        setEditingNote(updated)
        setNoteConflict(true)
        return
      }
      setNoteConflict(false)
      setEditingNote(null)
      setNoteText('')
    } catch (failure) {
      reportAnnotationError(failure, 'The note could not be updated. Try again.')
    } finally {
      setAnnotationPending(false)
    }
  }

  /**
   * Removing carries the moment it was captured (ADR-0040), and the row only
   * leaves the screen once the library has recorded the removal: a delete
   * that never lands must not look like one that did.
   */
  async function removeAnnotation(annotation: ReaderAnnotation) {
    /* a create still in flight must not be resurrected by its own answer */
    if (creatingRef.current.has(annotation.id)) removedRef.current.add(annotation.id)

    /* strictly after the create it undoes: a device whose clock stepped back
     * between making a highlight and deleting it still deletes it */
    const deletedAt = Math.max(Date.now(), annotation.createdAt + 1)

    try {
      await deleteAnnotation(bookId, annotation.id, { deletedAt })
      dropAnnotation(annotation)
    } catch (failure) {
      /* no such row: one deleted elsewhere */
      if (failure instanceof ApiError && failure.status === 404) {
        dropAnnotation(annotation)
        return
      }
      reportAnnotationError(failure, 'The annotation could not be removed. Try again.')
    }
  }

  const bookmark = annotations.find(
    (item) => item.kind === 'bookmark' && bookmarkOnCurrentPage(item),
  )

  const toggleBookmark = () => {
    const cfi = ready ? position?.cfi : undefined
    if (!cfi) return
    if (bookmark) {
      void removeAnnotation(bookmark)
      return
    }
    /* the precise page CFI, so "go to" lands on the page and a reflow only
     * moves the position, not the identity */
    void saveAnnotation({ kind: 'bookmark', cfi, color: 'opal' })
  }

  function jumpTo(annotation: ReaderAnnotation) {
    const view = viewRef.current
    if (!view) return

    /* An Android row is a locator, not a CFI: jump to the CFI its selected
     * text resolves to, best effort; fall back to its whole-book fraction or
     * its chapter when the text no longer matches. */
    if (annotation.dialect === 'locator') {
      void locatorCfi(annotation).then((cfi) => {
        if (cfi) {
          void view.goTo(cfi).then(() => setDrawer(null))
          return
        }
        const locator = parseReadiumLocator(annotation.cfi)
        if (!locator) return
        const fraction = locatorTotalFraction(locator)
        if (fraction !== null) {
          void view.goToFraction(fraction).then(() => setDrawer(null))
          return
        }
        void view.goTo(locator.href).then(() => setDrawer(null))
      })
      return
    }

    void view.goTo(annotation.cfi).then(() => setDrawer(null))
  }

  /* The range a palette action saves is read live at the tap, not taken from
   * the palette's state: a handle moved inside the 250 ms debounce has already
   * changed the document's selection, and that range — not the one the palette
   * opened with — is the one under the finger. The registered reader also drops
   * the pending debounce, so it cannot reopen the palette over the annotation
   * this tap is saving. Only when the document has no live range left does the
   * captured one stand (ADR-0057). */
  function liveSelection(captured: Selection): Selection {
    return freshSelectionRef.current?.() ?? captured
  }

  /* A palette tap saves the range it shows and ends it on the spot. The
   * answer's job is the row: an answer that deselected would land on whatever
   * the owner has selected by then, and a bookmark saved a moment earlier
   * emptied the range a pending read was about to open the palette on
   * (ADR-0088). */
  function endSelection() {
    viewRef.current?.deselect()
    setSelection(null)
    selectionOpenRef.current = false
  }

  /* Each opening and closing of the note dialog claims it, so a response that
   * arrives later leaves the new draft alone. */
  function openNoteDraft(draft: Selection) {
    noteOwnerRef.current += 1
    setNoteDraft(draft)
    setEditingNote(null)
    setNoteText('')
    setNoteConflict(false)
  }

  function openNoteEditor(annotation: ReaderAnnotation) {
    noteOwnerRef.current += 1
    setNoteDraft(null)
    setEditingNote(annotation)
    setNoteText(annotation.note ?? '')
    setNoteConflict(false)
  }

  function closeNoteDialog() {
    noteOwnerRef.current += 1
    setNoteDraft(null)
    setEditingNote(null)
    setNoteText('')
    setNoteConflict(false)
  }

  /* One card per annotation, whatever device wrote it (ADR-0083). A CFI names
   * its spine item through the engine; a locator names its chapter through the
   * resource it sits in, and only a row neither can place falls back to its
   * whole-book fraction. */
  const annotationView = viewRef.current?.book ? viewRef.current : null
  const sectionIds =
    annotationView?.book?.sections.map((section) => String(section.id)) ?? []
  const panelAnnotations: PanelAnnotation[] = annotations.map((annotation) => {
    const locator =
      annotation.dialect === 'locator' ? parseReadiumLocator(annotation.cfi) : null
    let index: number | undefined
    if (locator === null) {
      try {
        index = annotationView?.resolveNavigation(annotation.cfi)?.index
      } catch {
        index = undefined
      }
    } else {
      const found = locatorSectionIndex(sectionIds, locator.href)
      index = found < 0 ? undefined : found
    }

    const fraction = locator ? locatorTotalFraction(locator) : null
    const location =
      index !== undefined
        ? fixedLayout
          ? `p. ${index + 1}`
          : `Ch. ${index + 1}`
        : fraction !== null
          ? `${Math.round(fraction * 100)}%`
          : undefined

    return {
      id: annotation.id,
      kind: annotation.kind,
      page: (index ?? 0) + 1,
      location,
      excerpt: annotation.excerpt ?? undefined,
      note: annotation.note ?? undefined,
      color: annotation.color,
      createdAt: shortDate(annotation.createdAt),
    }
  })

  const panelById = new Map(annotations.map((annotation) => [annotation.id, annotation]))

  const menuWidth = 204
  const menuHeight = 92
  const menuTop = selection
    ? Math.min(
        Math.max(
          8,
          selection.bottom + 8 > window.innerHeight - menuHeight
            ? selection.top - menuHeight - 8
            : selection.bottom + 8,
        ),
        window.innerHeight - menuHeight - 8,
      )
    : 0
  const menuLeft = selection
    ? Math.min(
        Math.max(8, selection.left - menuWidth / 2),
        window.innerWidth - menuWidth - 8,
      )
    : 0

  const stageBackground = fixedLayout ? undefined : readerThemeColor(settings.theme)

  const noteInput = noteText.trim()
  /* nothing to send when the text did not change; an empty edit is only sent
   * when the button says it clears the note */
  const noteSubmitDisabled =
    annotationPending ||
    (editingNote ? noteInput === (editingNote.note ?? '').trim() : noteInput.length === 0)

  function noteActionLabel(note: string): string {
    if (annotationPending) return 'Saving…'
    if (!editingNote) return 'Save note'
    if (!note) return editingNote.note ? 'Clear note' : 'Update note'
    return 'Update note'
  }

  return (
    <div className="flex h-dvh flex-col bg-canvas">
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-line/80 bg-canvas px-1.5 sm:px-3">
        <IconButton label="Back to library" onClick={closeReader}>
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

        <IconButton label="Table of contents" onClick={() => setDrawer('toc')} disabled={chapters.length === 0}>
          <ListTree size={16} aria-hidden />
        </IconButton>

        <IconButton label="Annotations" onClick={() => setDrawer('annotations')}>
          <Highlighter size={16} aria-hidden />
        </IconButton>

        <ReaderSettings
          value={settings}
          onChange={changeSettings}
          variant={fixedLayout ? 'pdf' : 'text'}
        />
      </header>

      <main
        className={
          fixedLayout
            ? 'relative min-h-0 flex-1 overflow-hidden bg-shell'
            : 'relative min-h-0 flex-1 overflow-hidden'
        }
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
                  <Button variant="secondary" onClick={closeReader}>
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
                      : phase === 'opening'
                        ? `Opening the file${book ? ` · ${formatBytes(book.size)}` : ''}`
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
          bookmarked={Boolean(bookmark)}
          onBookmark={ready ? toggleBookmark : undefined}
          onDownload={ready && book ? saveFile : undefined}
          onClose={closeReader}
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

      <Drawer
        open={drawer === 'annotations'}
        title="Annotations"
        description={book?.title}
        onClose={() => setDrawer(null)}
        side="end"
      >
        <AnnotationsPanel
          title="In this book"
          annotations={panelAnnotations}
          onJump={(annotation) => {
            const target = panelById.get(annotation.id)
            if (target) jumpTo(target)
          }}
          onEdit={(annotation) => {
            const target = panelById.get(annotation.id)
            if (!target) return
            setDrawer(null)
            openNoteEditor(target)
          }}
          onDelete={(annotation) => {
            const target = panelById.get(annotation.id)
            if (target) void removeAnnotation(target)
          }}
        />
      </Drawer>

      {selection &&
        createPortal(
          <div
            ref={selectionMenuRef}
            role="toolbar"
            aria-label="Add annotation"
            className="fixed z-popover flex w-[204px] flex-col gap-1.5 rounded-xl bg-paper p-2 shadow-lift ring-1 ring-inset ring-line"
            style={{ top: menuTop, left: menuLeft }}
          >
            <p className="px-1 font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">
              Highlight
            </p>
            <div className="flex items-center gap-1.5">
              {HIGHLIGHT_ORDER.map((color) => (
                <button
                  key={color}
                  type="button"
                  aria-label={`${color} highlight`}
                  disabled={annotationPending}
                  onClick={() => {
                    const fresh = liveSelection(selection)
                    endSelection()
                    void saveAnnotation({
                      kind: 'highlight',
                      cfi: fresh.cfi,
                      excerpt: fresh.excerpt,
                      color,
                    })
                  }}
                  className="h-7 w-7 rounded-full ring-1 ring-inset ring-line transition-transform duration-fast ease-soft hover:scale-110"
                  style={{ backgroundColor: HIGHLIGHT_COLORS[color] }}
                />
              ))}
              <button
                type="button"
                onClick={() => {
                  const fresh = liveSelection(selection)
                  openNoteDraft(fresh)
                  endSelection()
                }}
                disabled={annotationPending}
                className="ml-1 inline-flex h-7 items-center gap-1 rounded-full px-2 text-meta text-ink-soft transition-colors duration-base hover:bg-wash hover:text-accent disabled:opacity-40"
              >
                <MessageSquarePlus size={12} aria-hidden />
                Note
              </button>
            </div>
          </div>,
          document.body,
        )}

      <Dialog
        open={Boolean(noteDraft || editingNote) && !sessionExpired}
        title={editingNote ? 'Edit note' : 'Add a note'}
        description={
          noteDraft || editingNote
            ? (() => {
                const excerpt = noteDraft?.excerpt ?? editingNote?.excerpt ?? ''
                return `“${excerpt.length > 120 ? `${excerpt.slice(0, 120)}…` : excerpt}”`
              })()
            : undefined
        }
        onClose={closeNoteDialog}
        footer={
          <>
            <Button variant="secondary" onClick={closeNoteDialog}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (editingNote) {
                  void saveEditedNote()
                  return
                }
                if (!noteDraft || !noteText.trim()) return
                void saveAnnotation({
                  kind: 'note',
                  cfi: noteDraft.cfi,
                  excerpt: noteDraft.excerpt,
                  note: noteText.trim(),
                  color: 'sand',
                })
              }}
              disabled={noteSubmitDisabled}
            >
              {noteActionLabel(noteInput)}
            </Button>
          </>
        }
      >
        <div className="grid gap-3">
          {noteConflict ? (
            <Alert tone="warning" title="Another device saved this note first">
              The library kept that version. Your text is still in the box, and saving again
              replaces the kept one with it.
            </Alert>
          ) : null}
          <Textarea
            label="Note"
            value={noteText}
            onChange={(event) => setNoteText(event.target.value)}
            maxLength={2000}
            rows={4}
            hint="It is attached to the passage and lives on the server."
          />
        </div>
      </Dialog>

      {/* The door over the open book: the reader underneath keeps its page, its
          pending position and the note it was typing (ADR-0081). */}
      {sessionExpired &&
        createPortal(
          <div
            ref={signInRef}
            role="dialog"
            aria-modal="true"
            aria-label="Sign in again"
            className="fixed inset-0 z-overlay overflow-y-auto bg-canvas"
          >
            <LoginScreen
              pending={sessionPending}
              error={sessionError}
              onSubmit={({ username, password }) => {
                void resumeAfterSignIn(username.trim(), password)
              }}
              footer={
                <div className="grid gap-3">
                  <Alert tone="warning" title="Your session expired">
                    Nothing is being saved. Sign in again and the page you were on is sent
                    first.
                  </Alert>
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setSessionExpired(false)
                      toast({
                        message: 'Nothing is being saved until you sign in again.',
                        tone: 'info',
                      })
                    }}
                  >
                    Keep reading without saving
                  </Button>
                </div>
              }
            />
          </div>,
          document.body,
        )}
    </div>
  )
}
