/*
 * The native reader screen: one book, Readium underneath, our chrome around it.
 *
 * The file comes from the offline store (`openFile`: the saved copy when
 * there is one, a download through it when there is not) and opens as a
 * `file://` URL. Where it opens is decided by the newer of the two positions
 * that matter: the library's row (read on every open) and this phone's copy.
 * `reconcileProgress` compares them by capture time, so opening a book never
 * replaces a position another device read later with the page one.
 *
 * A locator reopens exactly there. A desktop CFI cannot be read by this engine,
 * so `onPublicationReady` jumps into the chapter the row's `section` names; the
 * fraction only places the page inside it (ADR-0072, ADR-0084).
 *
 * Positions are written back as locators (`dialect: 'locator'`, JSON in the
 * `cfi` column), debounced 900 ms and flushed on unmount and when the app
 * backgrounds, through the offline queue — the same capture-time ordering the
 * web reader uses (ADR-0040). Opening a book does not write: `openingVerdict`
 * tells a settle from a move, the resume is recognised by the place the engine
 * landed on rather than by a key, and the book's start is never a capture
 * (ADR-0085).
 *
 * Highlights and notes are the selection menu's: five actions, coloured from
 * the brand palette, painted as one `annotations` decoration group. A row the
 * web reader wrote carries a CFI, which is another engine's coordinates: it is
 * painted at its excerpt in the chapter its spine item names (ADR-0090), listed
 * with that chapter, and jumping to it searches for the excerpt inside the
 * chapter before falling back to its start (ADR-0083). A PDF's navigator is
 * not selectable on Android (`capabilities.selection` is false for it), so a
 * PDF gets no selection menu and a persistent sentence saying why.
 */
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from 'react'
import {
  ActivityIndicator,
  Alert,
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  ReadiumView,
  type Capabilities,
  type DecorationActivatedEvent,
  type Link,
  type Locator,
  type PublicationErrorEvent,
  type PublicationReadyEvent,
  type ReadiumViewRef,
  type SelectionActionEvent,
  type SelectionEvent,
} from 'react-native-readium'
import Storage from 'expo-sqlite/kv-store'
import {
  ArrowLeft,
  Bookmark,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Highlighter,
  Info,
  ListTree,
  Minus,
  Moon,
  Plus,
  Scaling,
  StickyNote,
  Sun,
  Type,
  X,
} from 'lucide-react-native'
import type { BookDetail } from '../../shared/books.ts'
import type {
  AnnotationColor,
  ReaderAnnotation,
  ReadingProgress,
  SaveProgressRequest,
} from '../../shared/reader.ts'
import { Badge } from '../components/Badge'
import { Button } from '../components/Button'
import { ErrorState } from '../components/ErrorState'
import { IconButton } from '../components/IconButton'
import { ProgressBar } from '../components/ProgressBar'
import { formatDate, formatPercent } from '../components/format.ts'
import { libraryErrorMessage } from '../lib/api'
import { useOffline } from '../lib/offline/provider'
import { useRootNavigation } from '../lib/navigation'
import { useSession } from '../lib/session'
import { fonts } from '../theme/fonts'
import { borderWidth, tracking, useTheme } from '../theme'
import { AnnotationsPanel } from './AnnotationsPanel'
import {
  annotationLocator,
  bookmarkAtLocator,
  buildDecorations,
  chapterFractionForLocator,
  clampReaderSettings,
  defaultReaderSettings,
  excerptForSelection,
  fallbackLocatorType,
  flattenToc,
  fractionForLocator,
  hrefWithoutFragment,
  locatorForAnnotation,
  locatorForCfi,
  locatorKey,
  markForLocator,
  openingVerdict,
  parseLocator,
  parseReaderSettings,
  PDF_READ_ONLY_NOTICE,
  positionLabel,
  readerPreferences,
  resumeTargetFor,
  searchQueryForExcerpt,
  sectionForLocator,
  selectionActive,
  selectionDraftForAction,
  selectionSupported,
  serializeLocator,
  toFileUrl,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  LINE_HEIGHT_MAX,
  LINE_HEIGHT_MIN,
  SELECTION_ACTIONS,
  type ReaderSettings,
  type ReadingTheme,
} from './readerLogic'

export type ReaderScreenProps = {
  book: BookDetail
}

type Panel = 'toc' | 'annotations' | 'settings' | null

type OpenedFile = {
  url: string
  initialLocation?: Locator
}

type NoteTarget = {
  /** The passage a new note attaches to; `null` when editing a desktop row. */
  locator: Locator | null
  excerpt: string | null
  /** The row being edited; absent when the note is new. */
  editing: ReaderAnnotation | null
}

/** Where reader settings live on this device (the kv-store over SQLite). */
const SETTINGS_KEY = 'library.reader-settings'

/** The debounce every position write waits for, as on the web. */
const PROGRESS_DEBOUNCE_MS = 900

/**
 * How long an open waits for the engine to land its resume before a reported
 * place settles it: long enough for the programmatic jump, short enough that a
 * page turn is not swallowed all evening. It is a window the rules read per
 * report, not a timer that flips a switch (ADR-0085).
 */
const PROGRESS_ARM_DELAY_MS = 1_200

/** The web composer's ceiling (`Textarea maxLength`), and the server's is 4000. */
const NOTE_MAX_LENGTH = 2_000

/** A capitalised annotation colour, for labels. */
function colorLabel(color: AnnotationColor): string {
  return color.charAt(0).toUpperCase() + color.slice(1)
}

/** What an annotation row is headed by when it has no passage of its own. */
function annotationTitle(annotation: ReaderAnnotation): string {
  if (annotation.excerpt && annotation.excerpt.trim().length > 0) {
    return annotation.excerpt.trim()
  }
  if (annotation.kind === 'bookmark') return 'Bookmark'
  if (annotation.kind === 'note') return 'Note'
  return 'Highlighted passage'
}

/* ------------------------------------------------------------ small views -- */

/** A sheet: a dimmed scrim the owner can tap away, and a paper panel. */
function Sheet({
  visible,
  title,
  description,
  onClose,
  children,
}: {
  visible: boolean
  title: string
  description?: string
  onClose: () => void
  children: ReactNode
}): JSX.Element {
  const { colors, type, radius, space } = useTheme()
  const insets = useSafeAreaInsets()

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={{ flex: 1 }}
      >
        <View style={{ flex: 1, justifyContent: 'flex-end' }}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Close ${title}`}
            onPress={onClose}
            style={{
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: colors.scrim,
              opacity: 0.45,
            }}
          />
          <View
            style={{
              maxHeight: '92%',
              backgroundColor: colors.paper,
              borderTopLeftRadius: radius.xl,
              borderTopRightRadius: radius.xl,
              borderWidth: borderWidth.thin,
              borderBottomWidth: 0,
              borderColor: colors.line,
              paddingHorizontal: space.lg,
              paddingTop: space.sm,
              paddingBottom: insets.bottom + space.md,
              gap: space.sm,
            }}
          >
            <View
              accessible={false}
              importantForAccessibility="no-hide-descendants"
              style={{
                alignSelf: 'center',
                width: space['4xl'],
                height: space.xs,
                borderRadius: radius.full,
                backgroundColor: colors.line,
              }}
            />
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'flex-start',
                gap: space.sm,
              }}
            >
              <View style={{ flex: 1, gap: space.xs }}>
                <Text
                  accessibilityRole="header"
                  numberOfLines={2}
                  style={{
                    color: colors.ink,
                    fontFamily: fonts.display,
                    fontSize: type.title.fontSize,
                    lineHeight: type.title.lineHeight,
                    letterSpacing: tracking.snug * type.title.fontSize,
                  }}
                >
                  {title}
                </Text>
                {description ? (
                  <Text
                    numberOfLines={2}
                    style={{
                      color: colors['ink-muted'],
                      fontFamily: fonts.body,
                      fontSize: type.meta.fontSize,
                      lineHeight: type.meta.lineHeight,
                    }}
                  >
                    {description}
                  </Text>
                ) : null}
              </View>
              <IconButton
                label={`Close ${title}`}
                icon={({ color, size }) => <X size={size} color={color} />}
                onPress={onClose}
              />
            </View>
            <ScrollView
              keyboardShouldPersistTaps="handled"
              style={{ flexShrink: 1 }}
              contentContainerStyle={{ gap: space.md, paddingBottom: space.md }}
            >
              {children}
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  )
}

/** A labelled stepper: the glyph buttons are icons, the value is the readout. */
function StepperRow({
  label,
  valueLabel,
  onDecrease,
  onIncrease,
  decreaseDisabled,
  increaseDisabled,
}: {
  label: string
  valueLabel: string
  onDecrease: () => void
  onIncrease: () => void
  decreaseDisabled: boolean
  increaseDisabled: boolean
}): JSX.Element {
  const { colors, type, space } = useTheme()

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: space.md,
        minHeight: space['5xl'],
      }}
    >
      <Text
        style={{
          color: colors.ink,
          fontFamily: fonts.body,
          fontSize: type.body.fontSize,
          lineHeight: type.body.lineHeight,
        }}
      >
        {label}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.xs }}>
        <IconButton
          label={`Decrease ${label.toLowerCase()}`}
          disabled={decreaseDisabled}
          icon={({ color, size }) => <Minus size={size} color={color} />}
          onPress={onDecrease}
          style={{ backgroundColor: colors.shell }}
        />
        <Text
          accessibilityLiveRegion="polite"
          style={{
            minWidth: space['4xl'],
            textAlign: 'center',
            color: colors.ink,
            fontFamily: fonts.body,
            fontSize: type.body.fontSize,
            lineHeight: type.body.lineHeight,
          }}
        >
          {valueLabel}
        </Text>
        <IconButton
          label={`Increase ${label.toLowerCase()}`}
          disabled={increaseDisabled}
          icon={({ color, size }) => <Plus size={size} color={color} />}
          onPress={onIncrease}
          style={{ backgroundColor: colors.shell }}
        />
      </View>
    </View>
  )
}

/** A row of choices the reader picks between; selected is fill + state. */
function ChoiceRow<Choice extends string>({
  label,
  choices,
  value,
  onPick,
}: {
  label: string
  choices: readonly { value: Choice; label: string }[]
  value: Choice
  onPick: (choice: Choice) => void
}): JSX.Element {
  const { colors, type, radius, space } = useTheme()

  return (
    <View style={{ gap: space.sm }}>
      <Text
        style={{
          color: colors['ink-soft'],
          fontFamily: fonts.body,
          fontSize: type.eyebrow.fontSize,
          lineHeight: type.eyebrow.lineHeight,
          letterSpacing: tracking.eyebrow * type.eyebrow.fontSize,
          textTransform: 'uppercase',
        }}
      >
        {label}
      </Text>
      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {choices.map((choice) => {
          const selected = choice.value === value
          return (
            <Pressable
              key={choice.value}
              accessibilityRole="button"
              accessibilityLabel={`${label}: ${choice.label}`}
              accessibilityState={{ selected }}
              onPress={() => onPick(choice.value)}
              style={({ pressed }) => [
                {
                  flex: 1,
                  minHeight: space['5xl'],
                  paddingHorizontal: space.sm,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: radius.md,
                  borderWidth: borderWidth.thin,
                  borderColor: selected ? colors.accent : colors.line,
                  backgroundColor: selected ? colors.accent : colors.shell,
                },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text
                style={{
                  color: selected ? colors['on-accent'] : colors.ink,
                  fontFamily: fonts.body,
                  fontSize: type.meta.fontSize,
                  lineHeight: type.meta.lineHeight,
                }}
              >
                {choice.label}
              </Text>
            </Pressable>
          )
        })}
      </View>
    </View>
  )
}

/** The three reading themes, each with the icon the sheet uses. */
const THEME_CHOICES: {
  value: ReadingTheme
  label: string
  icon: typeof Sun
}[] = [
  { value: 'light', label: 'Paper', icon: Sun },
  { value: 'sepia', label: 'Sepia', icon: BookOpen },
  { value: 'dark', label: 'Night', icon: Moon },
]

/* ----------------------------------------------------------------- screen -- */

export function ReaderScreen({ book }: ReaderScreenProps): JSX.Element {
  const { colors, type, radius, space, mode } = useTheme()
  const insets = useSafeAreaInsets()
  const navigation = useRootNavigation()
  const offline = useOffline()
  const { api } = useSession()

  const viewRef = useRef<ReadiumViewRef>(null)
  const systemThemeRef = useRef<ReadingTheme>(mode === 'dark' ? 'dark' : 'light')

  const [openedFile, setOpenedFile] = useState<OpenedFile | null>(null)
  const [openFailure, setOpenFailure] = useState<string | null>(null)
  const [retryKey, setRetryKey] = useState(0)

  const [positions, setPositions] = useState<Locator[]>([])
  const [tocLinks, setTocLinks] = useState<Link[]>([])
  const [capabilities, setCapabilities] = useState<Capabilities | null>(null)
  const [publicationReady, setPublicationReady] = useState(false)
  const [openError, setOpenError] = useState<string | null>(null)
  const [readError, setReadError] = useState<string | null>(null)
  const [currentLocator, setCurrentLocator] = useState<Locator | null>(null)

  const [panel, setPanel] = useState<Panel>(null)
  const [selectedAnnotation, setSelectedAnnotation] =
    useState<ReaderAnnotation | null>(null)
  const [actionFailure, setActionFailure] = useState<string | null>(null)
  const [noteTarget, setNoteTarget] = useState<NoteTarget | null>(null)
  const [noteText, setNoteText] = useState('')
  const [noteSaving, setNoteSaving] = useState(false)
  /* the composer's own notice that the row it was based on moved: the reader's
   * failure banner sits under the sheet, so it could not be read from here */
  const [noteConflict, setNoteConflict] = useState(false)

  const [settings, setSettings] = useState<ReaderSettings>(() =>
    defaultReaderSettings(systemThemeRef.current),
  )
  const settingsRef = useRef(settings)

  /* refs the engine's stable callbacks read, so the view is never re-wired */
  const offlineRef = useRef(offline)
  offlineRef.current = offline
  const bookRef = useRef(book)
  bookRef.current = book
  const positionsRef = useRef<Locator[]>([])
  const currentLocatorRef = useRef<Locator | null>(null)
  const annotationsRef = useRef<ReaderAnnotation[]>([])
  const pendingProgressRef = useRef<SaveProgressRequest | null>(null)
  const progressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const progressCaptureRef = useRef(0)

  /* The open's settling: `openingVerdict` holds these rules, so a landing, a
   * settle and a move are told apart (ADR-0072, ADR-0085). */
  const publicationReadyRef = useRef(false)
  const progressArmedRef = useRef(false)
  const resumeTargetRef = useRef<Locator | null>(null)
  const lastWrittenKeyRef = useRef<string | null>(null)
  const resumeFractionRef = useRef<number | undefined>(undefined)
  /* the chapter the saved fraction places its page inside (ADR-0084) */
  const resumeSectionRef = useRef<number | undefined>(undefined)
  /* the chapter's resource, in the form the writer had it: the web's zip-root
   * path against this engine's absolute one, which is why it is matched as a
   * resource and beats the derived ordinal (ADR-0087) */
  const resumeHrefRef = useRef<string | undefined>(undefined)
  /* the place inside that chapter, on the one scale both engines measure the
   * same way: without it the resume lands at the chapter's start (ADR-0089) */
  const resumeChapterFractionRef = useRef<number | undefined>(undefined)
  /* when the open stops waiting for the engine to land its resume */
  const openDeadlineRef = useRef(0)
  /* the book's start: the publication's first position, or the first key */
  const startKeyRef = useRef<string | null>(null)
  /* the keys the opening emits (and the publication's first position), so a
   * late "opening" event cannot look like a move after a resume */
  const openingKeysRef = useRef<Set<string>>(new Set())
  /* the owner is holding words: a drag is not a page turn (ADR-0091) */
  const selectingRef = useRef(false)

  const annotations = offline.annotations(book.id)
  annotationsRef.current = annotations

  const isPdf = book.format === 'pdf'
  const selectionAllowed = selectionSupported(book.format, capabilities)
  const showPdfNotice = isPdf && !selectionAllowed

  /* Decorations rebuild only when an annotation actually changes: a
   * progress save reloads the offline rows, and repainting every
   * highlight on each page turn would flicker the page. */
  const annotationsSignature = annotations
    .map(
      (row) =>
        `${row.id}:${row.dialect ?? ''}:${row.kind}:${row.color}:${row.cfi}:` +
        `${row.excerpt ?? ''}:${row.note ?? ''}`,
    )
    .join('|')
  const decorations = useMemo(
    () => buildDecorations(annotations, positions, book.format),
    // The signature above is the change signal; the rows it summarises
    // are only re-read when it changes, and the positions only arrive
    // once, on publication ready.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [annotationsSignature, positions, book.format],
  )

  const preferences = useMemo(
    () => readerPreferences(settings, book.format),
    [settings, book.format],
  )
  const tocEntries = useMemo(
    () => flattenToc(tocLinks, positions, fallbackLocatorType(book.format)),
    [tocLinks, positions, book.format],
  )

  const fraction =
    currentLocator === null
      ? (offline.position(book.id)?.fraction ?? 0)
      : fractionForLocator(currentLocator, positions.length)
  const bookmark =
    currentLocator === null
      ? undefined
      : bookmarkAtLocator(annotations, currentLocator)

  /* ---------------------------------------------------------- settings -- */

  useEffect(() => {
    let active = true
    Storage.getItemAsync(SETTINGS_KEY)
      .then((raw) => {
        if (!active) return
        const loaded = parseReaderSettings(raw, systemThemeRef.current)
        settingsRef.current = loaded
        setSettings(loaded)
      })
      .catch(() => {
        /* the defaults already on screen are the settings; nothing to load */
      })
    return () => {
      active = false
    }
  }, [])

  const updateSettings = useCallback((patch: Partial<ReaderSettings>) => {
    const next = clampReaderSettings({ ...settingsRef.current, ...patch })
    settingsRef.current = next
    setSettings(next)
    Storage.setItemAsync(SETTINGS_KEY, JSON.stringify(next)).catch(() => {
      /* a setting that cannot be stored still applies for this session */
    })
  }, [])

  /* ---------------------------------------------------------- the open -- */

  useEffect(() => {
    let active = true
    publicationReadyRef.current = false
    progressArmedRef.current = false
    resumeTargetRef.current = null
    lastWrittenKeyRef.current = null
    startKeyRef.current = null
    openDeadlineRef.current = 0
    resumeFractionRef.current = undefined
    resumeSectionRef.current = undefined
    resumeHrefRef.current = undefined
    resumeChapterFractionRef.current = undefined
    progressCaptureRef.current = 0
    openingKeysRef.current.clear()
    selectingRef.current = false

    setOpenedFile(null)
    setOpenFailure(null)
    setOpenError(null)
    setReadError(null)
    setPublicationReady(false)
    setCapabilities(null)
    setPositions([])
    positionsRef.current = []
    setTocLinks([])
    setCurrentLocator(null)
    currentLocatorRef.current = null

    void (async () => {
      try {
        /* the in-memory position map is only as fresh as the last load */
        await offlineRef.current.refresh()

        /* The library is the other half of this phone's memory. A failed read
         * is not "no saved position": the local row still stands, and the
         * capture guard on the server keeps a later write honest. */
        let server: ReadingProgress | null = null
        if (api !== null) {
          try {
            server = await api.getProgress(bookRef.current.id)
          } catch {
            server = null
          }
        }
        const saved = await offlineRef.current.reconcileProgress(
          bookRef.current.id,
          server,
        )
        if (!active) return

        let initialLocation: Locator | undefined
        if (saved !== null && saved.dialect === 'locator') {
          initialLocation = parseLocator(saved.cfi) ?? undefined
          /* the place the engine must land on, never a key already accounted
             for: the report of the landing is the engine's own locator, and it
             can name the neighbouring position (ADR-0085) */
          if (initialLocation !== undefined) resumeTargetRef.current = initialLocation
        }

        if (
          saved !== null &&
          initialLocation === undefined &&
          (saved.section > 0 || saved.fraction > 0)
        ) {
          /* A row this engine cannot open as a locator — the desktop's CFI, or
           * a locator whose JSON did not survive — reopens in the chapter its
           * href names, and in the one its `section` names when the row carries
           * none, with the fraction only placing it inside that chapter: a
           * whole-book fraction is not the same quantity in the two engines,
           * and the derived ordinal is not the spine (ADR-0084, ADR-0087). */
          resumeSectionRef.current = saved.section
          resumeFractionRef.current = saved.fraction
          resumeHrefRef.current = saved.href
          resumeChapterFractionRef.current = saved.chapterFraction
        }

        const uri = await offlineRef.current.openFile(bookRef.current)
        if (!active) return

        setOpenedFile({
          url: toFileUrl(uri),
          ...(initialLocation ? { initialLocation } : {}),
        })
      } catch (failure) {
        if (!active) return
        setOpenFailure(
          `${libraryErrorMessage(failure)} The file may be missing on this phone or use a layout the reader cannot open.`,
        )
      }
    })()

    return () => {
      active = false
    }
  }, [book.id, book.format, retryKey, api])

  /* The server's annotation list, refreshed into the offline copy when the
   * network is there; the stored copy is what an offline open paints. */
  useEffect(() => {
    if (api === null) return
    let active = true
    const requestedAt = Date.now()
    api
      .listAnnotations(book.id)
      .then((rows) => {
        if (!active) {
          return undefined
        }
        return offlineRef.current.rememberAnnotations(book.id, rows, requestedAt)
      })
      .catch(() => {
        /* offline: the copy this phone already holds stays the list */
      })
    return () => {
      active = false
    }
  }, [api, book.id])

  /* ------------------------------------------------------------- progress -- */

  const flushProgress = useCallback(() => {
    if (progressTimerRef.current !== null) {
      clearTimeout(progressTimerRef.current)
      progressTimerRef.current = null
    }
    const pending = pendingProgressRef.current
    if (pending === null) return
    pendingProgressRef.current = null
    offlineRef.current.saveProgress(bookRef.current.id, pending).catch(() => {
      if (pendingProgressRef.current === null) pendingProgressRef.current = pending
    })
  }, [])

  /* The engine reports the viewport moving under a dragged selection handle as a
   * new locator — the same event a page turn produces — and the verdict answers
   * `follow: false` while words are held, so the reader neither repaints its
   * chrome nor writes a place the owner never turned to (ADR-0091). */
  const handleLocationChange = useCallback(
    (locator: Locator) => {
      const mark = markForLocator(locator)
      /* a publication with no positions offers no start key, so the first key
         the engine reports stands in for it: the book's start is never a
         capture (ADR-0085) */
      if (startKeyRef.current === null) startKeyRef.current = mark.key

      const verdict = openingVerdict(
        {
          ready: publicationReadyRef.current,
          armed: progressArmedRef.current,
          openingKeys: openingKeysRef.current,
          resumeTarget: resumeTargetRef.current,
          resumeOf: positionsRef.current.length,
          lastWrittenKey: lastWrittenKeyRef.current,
          startKey: startKeyRef.current,
          selecting: selectingRef.current,
        },
        mark,
        { now: Date.now(), deadline: openDeadlineRef.current },
      )

      if (!verdict.follow) return

      currentLocatorRef.current = locator
      setCurrentLocator(locator)

      if (verdict.arm) progressArmedRef.current = true
      /* the landing is consumed, so a move back to it later is a capture; the
         target survives everything else, so a landing after the deadline is
         still never a capture (ADR-0085) */
      if (verdict.reason === 'resumed' || verdict.write) resumeTargetRef.current = null
      /* the engine's own keys are remembered as opening keys, so a late repeat
         after the resume cannot look like a move */
      if (verdict.reason === 'opening') openingKeysRef.current.add(mark.key)
      if (verdict.remember) lastWrittenKeyRef.current = mark.key
      if (!verdict.write) return

      const capture = Math.max(Date.now(), progressCaptureRef.current + 1)
      progressCaptureRef.current = capture
      /* the place inside the chapter, on the scale the other engine measures the
       * same way: what a desktop needs to reopen this page instead of the
       * chapter's start (ADR-0089). A PDF has no chapter to be a fraction of —
       * its `section` is already the page */
      const chapterFraction =
        bookRef.current.format === 'pdf' ? undefined : chapterFractionForLocator(locator)
      pendingProgressRef.current = {
        cfi: serializeLocator(locator),
        dialect: 'locator',
        fraction: fractionForLocator(locator, positionsRef.current.length),
        section: sectionForLocator(
          positionsRef.current,
          locator,
          bookRef.current.format,
        ),
        /* the chapter's resource, in this engine's own form: the ordinal above
         * is derived from the positions list and shifts when that list skips a
         * spine item, while the resource cannot (ADR-0087) */
        href: hrefWithoutFragment(locator.href),
        ...(chapterFraction !== undefined ? { chapterFraction } : {}),
        updatedAt: capture,
      }

      if (progressTimerRef.current !== null) clearTimeout(progressTimerRef.current)
      progressTimerRef.current = setTimeout(flushProgress, PROGRESS_DEBOUNCE_MS)
    },
    [flushProgress],
  )

  /* A captured position is flushed on unmount and when the app backgrounds. */
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') flushProgress()
    })
    return () => {
      subscription.remove()
      flushProgress()
    }
  }, [flushProgress])

  /* -------------------------------------------------------------- engine -- */

  const handlePublicationReady = useCallback(
    (event: PublicationReadyEvent) => {
      positionsRef.current = event.positions
      setPositions(event.positions)
      setTocLinks(event.tableOfContents)
      setCapabilities(event.capabilities)
      setPublicationReady(true)
      publicationReadyRef.current = true
      /* the publication's first position is the book's start, and an opening
         key: neither is a capture (ADR-0085) */
      const first = event.positions[0]
      if (first !== undefined) {
        const start = locatorKey(first)
        startKeyRef.current = start
        openingKeysRef.current.add(start)
      }
      setOpenError(null)

      if (resumeFractionRef.current !== undefined) {
        const target = resumeTargetFor(
          event.positions,
          {
            section: resumeSectionRef.current ?? Number.NaN,
            fraction: resumeFractionRef.current,
            href: resumeHrefRef.current,
            chapterFraction: resumeChapterFractionRef.current,
          },
          bookRef.current.format,
        )
        resumeSectionRef.current = undefined
        resumeFractionRef.current = undefined
        resumeHrefRef.current = undefined
        resumeChapterFractionRef.current = undefined
        if (target !== undefined) {
          resumeTargetRef.current = target
          viewRef.current?.goTo(target)
        }
      }

      /* the open has this long to land its resume before a report settles it */
      openDeadlineRef.current = Date.now() + PROGRESS_ARM_DELAY_MS
    },
    [],
  )

  const handlePublicationError = useCallback((event: PublicationErrorEvent) => {
    const message =
      event.message.trim().length > 0
        ? event.message
        : 'The publication could not be opened.'
    if (event.stage === 'open') {
      setOpenError(message)
      setPublicationReady(false)
    } else {
      setReadError(message)
    }
  }, [])

  /* A selection is the owner holding words, and it is reported without asking
   * for it: the library already polls for one every 500 ms, so this costs a
   * ref write and never a render. The clear arrives as an event with neither a
   * locator nor words, so the flag ends with the drag (ADR-0091). */
  const handleSelectionChange = useCallback((event: SelectionEvent) => {
    selectingRef.current = selectionActive(event)
  }, [])

  const handleSelectionAction = useCallback((event: SelectionActionEvent) => {
    const draft = selectionDraftForAction(event.actionId)
    if (draft === null) return
    const excerpt = excerptForSelection(event.selectedText)

    /* A note needs words the owner types: hold the selection, open the
       composer, and create it only on Save. A highlight is the tap. */
    if (draft.kind === 'note') {
      setNoteTarget({ locator: event.locator, excerpt: excerpt ?? null, editing: null })
      setNoteText('')
      setNoteConflict(false)
      return
    }

    offlineRef
      .current.createAnnotation(bookRef.current.id, {
        kind: draft.kind,
        color: draft.color,
        cfi: serializeLocator(event.locator),
        dialect: 'locator',
        ...(excerpt ? { excerpt } : {}),
        createdAt: Date.now(),
      })
      .catch(() => {
        setActionFailure('The annotation could not be saved on this phone.')
      })
  }, [])

  const closeNoteComposer = useCallback(() => {
    setNoteTarget(null)
    setNoteText('')
    setNoteSaving(false)
    setNoteConflict(false)
    Keyboard.dismiss()
  }, [])

  const saveNote = useCallback(async () => {
    const target = noteTarget
    const text = noteText.trim()
    /* an empty draft is not a note; an empty edit clears one */
    if (target === null || (target.editing === null && text.length === 0)) return

    setNoteSaving(true)
    try {
      if (target.editing !== null) {
        /* The capture dates this save; the base is the row version the editor
         * was opened with, so a draft written before a change another device
         * made is refused instead of outranking it with a later save clock
         * (ADR-0078). */
        const { annotation: updated, applied } = await offlineRef.current.updateAnnotation(
          bookRef.current.id,
          target.editing.id,
          {
            note: text,
            updatedAt: Date.now(),
            baseUpdatedAt: target.editing.updatedAt,
          },
        )
        setSelectedAnnotation((current) =>
          current !== null && current.id === updated.id ? updated : current,
        )
        if (!applied) {
          /* Adopt the kept row as the base of the next attempt and leave the
           * composer open with the text in it: nothing typed is lost, and a
           * second Save is based on what the library actually holds. */
          setNoteTarget((current) =>
            current !== null && current.editing !== null
              ? { ...current, editing: updated }
              : current,
          )
          setNoteConflict(true)
          return
        }
        setNoteConflict(false)
      } else if (target.locator !== null) {
        await offlineRef.current.createAnnotation(bookRef.current.id, {
          kind: 'note',
          color: 'sand',
          cfi: serializeLocator(target.locator),
          dialect: 'locator',
          ...(target.excerpt ? { excerpt: target.excerpt } : {}),
          note: text,
          createdAt: Date.now(),
        })
      }
      setNoteTarget(null)
      setNoteText('')
      Keyboard.dismiss()
    } catch {
      setActionFailure('The note could not be saved. Try again.')
    } finally {
      setNoteSaving(false)
    }
  }, [noteTarget, noteText])

  const handleDecorationActivated = useCallback(
    (event: DecorationActivatedEvent) => {
      const annotation = annotationsRef.current.find(
        (row) => row.id === event.decoration.id,
      )
      if (annotation === undefined) return
      setActionFailure(null)
      setSelectedAnnotation(annotation)
    },
    [],
  )

  /* -------------------------------------------------------------- actions -- */

  const goToLocator = useCallback((locator: Locator) => {
    setPanel(null)
    setSelectedAnnotation(null)
    viewRef.current?.goTo(locator)
  }, [])

  /**
   * Takes the owner to an annotation, whatever engine wrote it (ADR-0083).
   *
   * A locator is the place itself. A CFI is another engine's coordinates: all
   * this reader knows of it is the chapter its spine item names, so it goes
   * there — and, when the row quotes a passage, searches for that phrase inside
   * that chapter first, which lands on the passage rather than the chapter's
   * first page. A search that finds nothing, or a bookmark with no text to look
   * for, still lands on the chapter's start.
   */
  const goToAnnotation = useCallback(
    (annotation: ReaderAnnotation) => {
      const saved = locatorForAnnotation(annotation)
      if (saved !== null) {
        goToLocator(saved)
        return
      }

      const view = viewRef.current
      const chapter = locatorForCfi(
        annotation.cfi,
        positionsRef.current,
        bookRef.current.format,
      )
      const quote = searchQueryForExcerpt(annotation.excerpt)
      setPanel(null)
      setSelectedAnnotation(null)

      const nowhere = (): void => {
        setActionFailure('This note points at a place this copy of the book does not have.')
      }

      if (view === null) return
      const land = (target: Locator | null): void => {
        if (target === null) {
          nowhere()
          return
        }
        if (viewRef.current !== view) return
        try {
          view.goTo(target)
        } catch {
          /* the view was torn down under the tap */
        }
      }

      if (quote === null) {
        land(chapter)
        return
      }

      void (async () => {
        let hit: Locator | undefined
        try {
          const page = await view.search(quote)
          const wanted = chapter === null ? null : hrefWithoutFragment(chapter.href)
          hit = page.isSupported
            ? page.results.find(
                (result) =>
                  wanted === null || hrefWithoutFragment(result.locator.href) === wanted,
              )?.locator
            : undefined
        } catch {
          hit = undefined
        } finally {
          try {
            view.cancelSearch()
          } catch {
            /* the iterator was already released, or the view is gone */
          }
        }
        land(hit ?? chapter)
      })()
    },
    [goToLocator],
  )

  const createBookmark = useCallback(() => {
    const locator = currentLocatorRef.current
    if (locator === null) return
    /* one bookmark per place, as on the web reader */
    if (bookmarkAtLocator(annotationsRef.current, locator) !== undefined) return
    offlineRef
      .current.createAnnotation(bookRef.current.id, {
        kind: 'bookmark',
        color: 'opal',
        cfi: serializeLocator(locator),
        dialect: 'locator',
        createdAt: Date.now(),
      })
      .catch(() => {
        setActionFailure('The bookmark could not be saved on this phone.')
      })
  }, [])

  const toggleBookmark = useCallback(() => {
    const locator = currentLocatorRef.current
    if (locator === null) return
    const existing = bookmarkAtLocator(annotationsRef.current, locator)
    if (existing === undefined) {
      createBookmark()
      return
    }
    offlineRef
      .current.deleteAnnotation(bookRef.current.id, existing.id, Date.now())
      .catch(() => {
        setActionFailure('The bookmark could not be removed on this phone.')
      })
  }, [createBookmark])

  const openNoteEditor = useCallback((annotation: ReaderAnnotation) => {
    setPanel(null)
    setSelectedAnnotation(null)
    /* A desktop CFI has no locator this engine could create *at*, but the note
     * text lives on the server row either way: editing it is a PATCH, not a
     * position write, so it stays available. */
    setNoteTarget({
      locator: locatorForAnnotation(annotation),
      excerpt: annotation.excerpt,
      editing: annotation,
    })
    setNoteText(annotation.note ?? '')
    setNoteConflict(false)
  }, [])

  const deleteAnnotation = useCallback(
    (annotation: ReaderAnnotation) => {
      offlineRef
        .current.deleteAnnotation(bookRef.current.id, annotation.id, Date.now())
        .then(() => {
          setSelectedAnnotation((current) =>
            current !== null && current.id === annotation.id ? null : current,
          )
        })
        .catch(() => {
          setActionFailure('The annotation could not be removed on this phone.')
        })
    },
    [],
  )

  const retry = useCallback(() => {
    setRetryKey((current) => current + 1)
  }, [])

  /* ---------------------------------------------------------------- render -- */

  const header = (
    <View
      style={{
        backgroundColor: colors.shell,
        borderBottomWidth: borderWidth.thin,
        borderBottomColor: colors.line,
        paddingTop: insets.top,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.xs,
          minHeight: space['6xl'],
          paddingHorizontal: space.xs,
        }}
      >
        <IconButton
          label="Back to the book"
          icon={({ color, size }) => <ArrowLeft size={size} color={color} />}
          onPress={() => navigation.goBack()}
        />
        <View style={{ flex: 1, minWidth: 0, paddingHorizontal: space.xs }}>
          <Text
            numberOfLines={1}
            accessibilityRole="header"
            style={{
              color: colors.ink,
              fontFamily: fonts.display,
              fontSize: type.body.fontSize,
              lineHeight: type.body.lineHeight,
              letterSpacing: tracking.snug * type.body.fontSize,
            }}
          >
            {book.title}
          </Text>
          <Text
            numberOfLines={1}
            style={{
              color: colors['ink-muted'],
              fontFamily: fonts.body,
              fontSize: type.eyebrow.fontSize,
              lineHeight: type.eyebrow.lineHeight,
              letterSpacing: tracking.eyebrow * type.eyebrow.fontSize,
              textTransform: 'uppercase',
            }}
          >
            {book.authors.length > 0 ? book.authors.join(', ') : 'Unknown author'}
          </Text>
        </View>
        <IconButton
          label="Table of contents"
          icon={({ color, size }) => <ListTree size={size} color={color} />}
          onPress={() => setPanel('toc')}
        />
        <IconButton
          label="Annotations"
          selected={panel === 'annotations'}
          icon={({ color, size }) => <Highlighter size={size} color={color} />}
          onPress={() => {
            setPanel('annotations')
            void offline.flush()
          }}
        />
        <IconButton
          label="Reading settings"
          selected={panel === 'settings'}
          icon={({ color, size }) => <Type size={size} color={color} />}
          onPress={() => setPanel('settings')}
        />
      </View>
    </View>
  )

  const footer = (
    <View
      style={{
        backgroundColor: colors.shell,
        borderTopWidth: borderWidth.thin,
        borderTopColor: colors.line,
        paddingHorizontal: space.lg,
        paddingTop: space.sm,
        paddingBottom: insets.bottom + space.sm,
        gap: space.sm,
      }}
    >
      <ProgressBar value={fraction} label={`${formatPercent(fraction)} read`} />
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: space.sm,
          paddingHorizontal: space.xs,
          borderRadius: radius.full,
          borderWidth: borderWidth.thin,
          borderColor: colors.line,
          backgroundColor: colors.paper,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <IconButton
            label="Previous page"
            disabled={!publicationReady || fraction <= 0.0005}
            icon={({ color, size }) => (
              <ChevronLeft size={size} color={color} />
            )}
            onPress={() => viewRef.current?.goBackward()}
          />
          <Text
            accessibilityLiveRegion="polite"
            numberOfLines={1}
            style={{
              minWidth: space['4xl'],
              textAlign: 'center',
              color: colors['ink-soft'],
              fontFamily: fonts.body,
              fontSize: type.caption.fontSize,
              lineHeight: type.caption.lineHeight,
            }}
          >
            {isPdf
              ? positionLabel(currentLocator, positions.length)
              : formatPercent(fraction)}
          </Text>
          <IconButton
            label="Next page"
            disabled={!publicationReady || fraction >= 0.9995}
            icon={({ color, size }) => (
              <ChevronRight size={size} color={color} />
            )}
            onPress={() => viewRef.current?.goForward()}
          />
        </View>

        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          {isPdf ? (
            <IconButton
              label={settings.pdfFit === 'width' ? 'Fit the page' : 'Fit the page width'}
              icon={({ color, size }) => <Scaling size={size} color={color} />}
              onPress={() =>
                updateSettings({ pdfFit: settings.pdfFit === 'width' ? 'contain' : 'width' })
              }
              />
          ) : (
            <>
              <IconButton
                label="Smaller text"
                disabled={settings.fontSize <= FONT_SIZE_MIN}
                icon={({ color }) => (
                  <Text style={{ color, fontFamily: fonts.body, fontSize: type.meta.fontSize }}>
                    A−
                  </Text>
                )}
                onPress={() => updateSettings({ fontSize: settings.fontSize - 1 })}
                  />
              <IconButton
                label="Larger text"
                disabled={settings.fontSize >= FONT_SIZE_MAX}
                icon={({ color }) => (
                  <Text style={{ color, fontFamily: fonts.body, fontSize: type.body.fontSize }}>
                    A+
                  </Text>
                )}
                onPress={() => updateSettings({ fontSize: settings.fontSize + 1 })}
                  />
            </>
          )}
          <IconButton
            label={bookmark ? 'Remove bookmark' : 'Bookmark this page'}
            selected={bookmark !== undefined}
            disabled={currentLocator === null}
            icon={({ color, size }) => (
              <Bookmark
                size={size}
                color={color}
                fill={bookmark ? color : 'none'}
              />
            )}
            onPress={toggleBookmark}
          />
        </View>
      </View>
    </View>
  )

  const body = (() => {
    if (openFailure !== null) {
      return (
        <View
          style={{
            flex: 1,
            backgroundColor: colors.page,
            justifyContent: 'center',
            padding: space.lg,
          }}
        >
          <ErrorState
            title="The book could not open"
            message={openFailure}
            onRetry={retry}
          />
        </View>
      )
    }

    if (openError !== null) {
      return (
        <View
          style={{
            flex: 1,
            backgroundColor: colors.page,
            justifyContent: 'center',
            padding: space.lg,
          }}
        >
          <ErrorState
            title="The book could not open"
            message={openError}
            onRetry={retry}
          />
        </View>
      )
    }

    if (openedFile === null) {
      return (
        <View
          style={{
            flex: 1,
            backgroundColor: colors.page,
            alignItems: 'center',
            justifyContent: 'center',
            gap: space.md,
            padding: space.lg,
          }}
        >
          <ActivityIndicator color={colors.accent} accessibilityLabel="Opening the book" />
          <Text
            style={{
              color: colors['ink-muted'],
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            Opening the book…
          </Text>
        </View>
      )
    }

    return (
      <View style={{ flex: 1, backgroundColor: colors.page }}>
        <View style={{ flex: 1 }}>
          <ReadiumView
            key={retryKey}
            ref={viewRef}
            file={openedFile}
            style={{ flex: 1 }}
            preferences={preferences}
            decorations={decorations}
            selectionActions={selectionAllowed ? SELECTION_ACTIONS : undefined}
            onLocationChange={handleLocationChange}
            onSelectionChange={handleSelectionChange}
            onPublicationReady={handlePublicationReady}
            onPublicationError={handlePublicationError}
            onSelectionAction={handleSelectionAction}
            onDecorationActivated={handleDecorationActivated}
          />
          {!publicationReady ? (
            <View
              pointerEvents="none"
              style={{
                position: 'absolute',
                top: 0,
                right: 0,
                bottom: 0,
                left: 0,
                alignItems: 'center',
                justifyContent: 'center',
                gap: space.md,
                backgroundColor: colors.page,
              }}
            >
              <ActivityIndicator color={colors.accent} accessibilityLabel="Opening the book" />
              <Text
                style={{
                  color: colors['ink-muted'],
                  fontFamily: fonts.body,
                  fontSize: type.meta.fontSize,
                  lineHeight: type.meta.lineHeight,
                }}
              >
                Opening the book…
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    )
  })()

  const editedNote = noteTarget?.editing ?? null
  const noteSubmitDisabled =
    noteSaving ||
    (editedNote === null
      ? noteText.trim().length === 0
      : noteText.trim() === (editedNote.note ?? '').trim())

  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
      {header}

      {showPdfNotice ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.sm,
            backgroundColor: colors.wash,
            paddingHorizontal: space.lg,
            paddingVertical: space.sm,
          }}
        >
          <Info size={space.xl} color={colors['ink-soft']} aria-hidden />
          <Text
            accessibilityRole="alert"
            style={{
              flex: 1,
              color: colors['ink-soft'],
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            {PDF_READ_ONLY_NOTICE}
          </Text>
        </View>
      ) : null}

      {readError !== null ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.sm,
            backgroundColor: colors.wash,
            paddingLeft: space.lg,
          }}
        >
          <Text
            accessibilityRole="alert"
            style={{
              flex: 1,
              color: colors['ink-soft'],
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            {readError}
          </Text>
          <IconButton
            label="Dismiss the reading error"
            icon={({ color, size }) => <X size={size} color={color} />}
            onPress={() => setReadError(null)}
          />
        </View>
      ) : null}

      {actionFailure !== null ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.sm,
            backgroundColor: colors.wash,
            paddingLeft: space.lg,
          }}
        >
          <Text
            accessibilityRole="alert"
            style={{
              flex: 1,
              color: colors.danger,
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            {actionFailure}
          </Text>
          <IconButton
            label="Dismiss the annotation error"
            icon={({ color, size }) => <X size={size} color={color} />}
            onPress={() => setActionFailure(null)}
          />
        </View>
      ) : null}

      {body}
      {footer}

      {/* ---------------------------------------------------------- contents -- */}
      <Sheet
        visible={panel === 'toc'}
        title="Contents"
        description={book.title}
        onClose={() => setPanel(null)}
      >
        {tocEntries.length === 0 ? (
          <Text
            style={{
              color: colors['ink-muted'],
              fontFamily: fonts.body,
              fontSize: type.body.fontSize,
              lineHeight: type.body.lineHeight,
              paddingVertical: space.lg,
            }}
          >
            {publicationReady
              ? 'This book has no contents list.'
              : 'The contents are ready when the book opens.'}
          </Text>
        ) : (
          tocEntries.map((entry) => {
            const active =
              currentLocator !== null &&
              entry.locator.href !== undefined &&
              currentLocator.href !== undefined &&
              entry.locator.href.split('#')[0] === currentLocator.href.split('#')[0]
            return (
              <Pressable
                key={entry.key}
                accessibilityRole="button"
                accessibilityLabel={entry.title}
                accessibilityState={{ selected: active }}
                onPress={() => goToLocator(entry.locator)}
                style={({ pressed }) => [
                  {
                    minHeight: space['5xl'],
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: space.sm,
                    paddingVertical: space.sm,
                    paddingLeft: space.sm + entry.depth * space.lg,
                    paddingRight: space.sm,
                    borderRadius: radius.md,
                    backgroundColor: active ? colors.wash : 'transparent',
                  },
                  pressed && { opacity: 0.7 },
                ]}
              >
                <View
                  accessible={false}
                  importantForAccessibility="no-hide-descendants"
                  style={{
                    width: space.sm,
                    height: space.sm,
                    borderRadius: radius.full,
                    backgroundColor: active ? colors.accent : colors.line,
                  }}
                />
                <Text
                  numberOfLines={3}
                  style={{
                    flex: 1,
                    color: active ? colors.accent : colors.ink,
                    fontFamily: fonts.body,
                    fontSize: type.body.fontSize,
                    lineHeight: type.body.lineHeight,
                  }}
                >
                  {entry.title}
                </Text>
              </Pressable>
            )
          })
        )}
      </Sheet>

      {/* ------------------------------------------------------- annotations -- */}
      <Sheet
        visible={panel === 'annotations'}
        title="Annotations"
        description={book.title}
        onClose={() => setPanel(null)}
      >
        <AnnotationsPanel
          annotations={annotations}
          positions={positions}
          format={book.format}
          pending={offline.pending}
          pendingCount={offline.pendingCount}
          emptyDescription={
            isPdf
              ? PDF_READ_ONLY_NOTICE
              : 'Select a passage to add a highlight or a note.'
          }
          onJump={goToAnnotation}
          onEdit={openNoteEditor}
          onDelete={deleteAnnotation}
          onSync={() => {
            void offline.flush()
          }}
        />
      </Sheet>

      {/* ---------------------------------------------------------- settings -- */}
      <Sheet
        visible={panel === 'settings'}
        title="Reading settings"
        description={book.title}
        onClose={() => setPanel(null)}
      >
        <View style={{ gap: space.lg, paddingVertical: space.xs }}>
          {/* Typography is EPUB-only in Readium; a PDF shows fit instead. */}
          {!isPdf ? (
            <>
              <StepperRow
                label="Text size"
                valueLabel={String(settings.fontSize)}
                decreaseDisabled={settings.fontSize <= FONT_SIZE_MIN}
                increaseDisabled={settings.fontSize >= FONT_SIZE_MAX}
                onDecrease={() => updateSettings({ fontSize: settings.fontSize - 1 })}
                onIncrease={() => updateSettings({ fontSize: settings.fontSize + 1 })}
              />
              <StepperRow
                label="Line spacing"
                valueLabel={settings.lineHeight.toFixed(1)}
                decreaseDisabled={settings.lineHeight <= LINE_HEIGHT_MIN}
                increaseDisabled={settings.lineHeight >= LINE_HEIGHT_MAX}
                onDecrease={() =>
                  updateSettings({ lineHeight: settings.lineHeight - 0.1 })
                }
                onIncrease={() =>
                  updateSettings({ lineHeight: settings.lineHeight + 0.1 })
                }
              />
            </>
          ) : null}

          <View style={{ gap: space.sm }}>
            <Text
              style={{
                color: colors['ink-soft'],
                fontFamily: fonts.body,
                fontSize: type.eyebrow.fontSize,
                lineHeight: type.eyebrow.lineHeight,
                letterSpacing: tracking.eyebrow * type.eyebrow.fontSize,
                textTransform: 'uppercase',
              }}
            >
              Theme
            </Text>
            <View style={{ flexDirection: 'row', gap: space.sm }}>
              {THEME_CHOICES.map((choice) => {
                const selected = choice.value === settings.theme
                const ChoiceIcon = choice.icon
                return (
                  <Pressable
                    key={choice.value}
                    accessibilityRole="button"
                    accessibilityLabel={`Reading theme: ${choice.label}`}
                    accessibilityState={{ selected }}
                    onPress={() => updateSettings({ theme: choice.value })}
                    style={({ pressed }) => [
                      {
                        flex: 1,
                        minHeight: space['5xl'],
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: space.xs,
                        borderRadius: radius.md,
                        borderWidth: borderWidth.thin,
                        borderColor: selected ? colors.accent : colors.line,
                        backgroundColor: selected ? colors.wash : colors.shell,
                      },
                      pressed && { opacity: 0.8 },
                    ]}
                  >
                    <ChoiceIcon
                      size={space.xl}
                      color={selected ? colors.accent : colors['ink-soft']}
                      aria-hidden
                    />
                    <Text
                      style={{
                        color: selected ? colors.accent : colors.ink,
                        fontFamily: fonts.body,
                        fontSize: type.caption.fontSize,
                        lineHeight: type.caption.lineHeight,
                      }}
                    >
                      {choice.label}
                    </Text>
                  </Pressable>
                )
              })}
            </View>
          </View>

          {isPdf ? (
            <ChoiceRow
              label="Page fit"
              value={settings.pdfFit}
              choices={[
                { value: 'contain', label: 'Fit page' },
                { value: 'width', label: 'Fit width' },
              ]}
              onPick={(pdfFit) => updateSettings({ pdfFit })}
            />
          ) : null}
        </View>
      </Sheet>

      {/* ------------------------------------------------------- note composer -- */}
      <Sheet
        visible={noteTarget !== null}
        title={noteTarget?.editing ? 'Edit note' : 'Add a note'}
        description={
          noteTarget?.excerpt
            ? `“${noteTarget.excerpt.length > 120 ? `${noteTarget.excerpt.slice(0, 120)}…` : noteTarget.excerpt}”`
            : undefined
        }
        onClose={closeNoteComposer}
      >
        <View style={{ gap: space.md, paddingVertical: space.xs }}>
          {noteConflict ? (
            <Text
              accessibilityRole="alert"
              style={{
                color: colors.danger,
                fontFamily: fonts.body,
                fontSize: type.meta.fontSize,
                lineHeight: type.meta.lineHeight,
              }}
            >
              Another device saved this note first. The library kept that version; your text is
              still here, and saving again replaces the kept one with it.
            </Text>
          ) : null}
          <TextInput
            value={noteText}
            onChangeText={setNoteText}
            multiline
            autoFocus
            maxLength={NOTE_MAX_LENGTH}
            accessibilityLabel="Note"
            placeholder="Write a note"
            placeholderTextColor={colors['ink-muted']}
            style={{
              minHeight: space['7xl'],
              maxHeight: space['7xl'] * 3,
              borderWidth: borderWidth.thin,
              borderColor: colors.line,
              borderRadius: radius.md,
              padding: space.md,
              backgroundColor: colors.canvas,
              color: colors.ink,
              fontFamily: fonts.body,
              fontSize: type.body.fontSize,
              lineHeight: type.body.lineHeight,
              textAlignVertical: 'top',
            }}
          />
          <Text
            style={{
              color: colors['ink-muted'],
              fontFamily: fonts.body,
              fontSize: type.caption.fontSize,
              lineHeight: type.caption.lineHeight,
            }}
          >
            It is attached to the passage and lives on the server.
          </Text>
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <Button label="Cancel" variant="secondary" onPress={closeNoteComposer} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                label={noteTarget?.editing ? 'Save changes' : 'Save note'}
                pending={noteSaving}
                disabled={noteSubmitDisabled}
                onPress={() => {
                  void saveNote()
                }}
              />
            </View>
          </View>
        </View>
      </Sheet>

      {/* --------------------------------------------- annotation detail sheet -- */}
      <Sheet
        visible={selectedAnnotation !== null}
        title="Annotation"
        description={selectedAnnotation ? annotationTitle(selectedAnnotation) : undefined}
        onClose={() => setSelectedAnnotation(null)}
      >
        {selectedAnnotation !== null ? (
          <AnnotationDetail
            annotation={selectedAnnotation}
            positions={positions}
            format={book.format}
            onEdit={() => openNoteEditor(selectedAnnotation)}
            onDelete={() => deleteAnnotation(selectedAnnotation)}
          />
        ) : null}
      </Sheet>
    </View>
  )
}

/* ----------------------------------------------------------- detail sheet -- */

function AnnotationDetail({
  annotation,
  positions,
  format,
  onEdit,
  onDelete,
}: {
  annotation: ReaderAnnotation
  positions: Locator[]
  format: BookDetail['format']
  onEdit: () => void
  onDelete: () => void
}): JSX.Element {
  const { colors, type, radius, space } = useTheme()
  const locator = annotationLocator(annotation, positions, format)
  const section =
    locator === null ? null : sectionForLocator(positions, locator, format)
  const place =
    section === null
      ? 'Not in this copy'
      : format === 'pdf'
        ? `Page ${section + 1}`
        : `Chapter ${section + 1}`
  const Icon =
    annotation.kind === 'bookmark'
      ? Bookmark
      : annotation.kind === 'note'
        ? StickyNote
        : Highlighter

  return (
    <View style={{ gap: space.md, paddingVertical: space.xs }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.xs }}>
        <Icon size={space.lg} color={colors['ink-muted']} aria-hidden />
        <Text
          style={{
            color: colors['ink-muted'],
            fontFamily: fonts.body,
            fontSize: type.eyebrow.fontSize,
            lineHeight: type.eyebrow.lineHeight,
            letterSpacing: tracking.widest * type.eyebrow.fontSize,
            textTransform: 'uppercase',
          }}
        >
          {annotation.kind}
        </Text>
        <Text
          style={{
            color: colors['ink-muted'],
            fontFamily: fonts.body,
            fontSize: type.eyebrow.fontSize,
            lineHeight: type.eyebrow.lineHeight,
          }}
        >
          {place}
        </Text>
        <Badge variant="accent">{colorLabel(annotation.color)}</Badge>
      </View>

      {annotation.excerpt ? (
        <Text
          style={{
            color: colors.ink,
            fontFamily: fonts.display,
            fontSize: type.lead.fontSize,
            lineHeight: type.lead.lineHeight,
          }}
        >
          {`“${annotation.excerpt.trim()}”`}
        </Text>
      ) : null}

      {annotation.note ? (
        <Text
          style={{
            paddingHorizontal: space.md,
            paddingVertical: space.md,
            borderRadius: radius.md,
            backgroundColor: colors.shell,
            color: colors['ink-soft'],
            fontFamily: fonts.body,
            fontSize: type.body.fontSize,
            lineHeight: type.body.lineHeight,
          }}
        >
          {annotation.note}
        </Text>
      ) : null}

      <Text
        style={{
          color: colors['ink-muted'],
          fontFamily: fonts.body,
          fontSize: type.caption.fontSize,
          lineHeight: type.caption.lineHeight,
        }}
      >
        {formatDate(annotation.createdAt)}
      </Text>

      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {annotation.kind !== 'bookmark' ? (
          <View style={{ flex: 1 }}>
            <Button
              label="Edit note"
              variant="secondary"
              onPress={onEdit}
            />
          </View>
        ) : null}
        <View style={{ flex: 1 }}>
          <Button
            label="Delete"
            variant="danger"
            onPress={() => {
              Alert.alert(
                'Delete this annotation?',
                'The highlight and its note will be removed from this book.',
                [
                  { text: 'Cancel', style: 'cancel' },
                  {
                    text: 'Delete annotation',
                    style: 'destructive',
                    onPress: onDelete,
                  },
                ],
              )
            }}
          />
        </View>
      </View>
    </View>
  )
}
