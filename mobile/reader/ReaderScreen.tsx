/*
 * The native reader screen: one book, Readium underneath, our chrome around it.
 *
 * The file comes from the offline store (`openFile`: the saved copy when
 * there is one, a download through it when there is not) and opens as a
 * `file://` URL. Where it opens depends on the saved position's dialect:
 * a locator reopens exactly there, while a desktop CFI cannot be read by
 * this engine at all — the publication opens at its start and
 * `onPublicationReady` jumps to the position nearest the saved fraction.
 *
 * Positions are written back as locators (`dialect: 'locator'`, JSON in
 * the `cfi` column), debounced 900 ms and flushed on unmount and when the
 * app backgrounds, through the offline queue — the same capture-time
 * ordering the web reader uses (ADR-0040).
 *
 * Highlights and notes are the selection menu's: five actions, coloured
 * from the brand palette, painted as one `annotations` decoration group.
 * Desktop (CFI) annotations are never painted; the panel lists them and
 * says where they were made. A PDF's navigator is not selectable on
 * Android (`capabilities.selection` is false for it), so a PDF gets no
 * selection menu and a persistent sentence saying why.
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
  AppState,
  Modal,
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
} from 'react-native-readium'
import Storage from 'expo-sqlite/kv-store'
import type { BookDetail } from '../../shared/books.ts'
import type {
  AnnotationColor,
  ReaderAnnotation,
  SaveProgressRequest,
} from '../../shared/reader.ts'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { ErrorState } from '../components/ErrorState'
import { ProgressBar } from '../components/ProgressBar'
import { formatDate, formatPercent } from '../components/format.ts'
import { libraryErrorMessage } from '../lib/api'
import { useOffline } from '../lib/offline/provider'
import { useRootNavigation } from '../lib/navigation'
import { useSession } from '../lib/session'
import { fonts } from '../theme/fonts'
import { borderWidth, tracking, useTheme } from '../theme'
import {
  buildDecorations,
  clampReaderSettings,
  defaultReaderSettings,
  excerptForSelection,
  fallbackLocatorType,
  flattenToc,
  fractionForLocator,
  hexForAnnotationColor,
  isLocatorAnnotation,
  locatorForAnnotation,
  nearestPositionToFraction,
  parseLocator,
  parseReaderSettings,
  PDF_READ_ONLY_NOTICE,
  readerPreferences,
  sectionIndexForLocator,
  selectionDraftForAction,
  selectionSupported,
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

/** Where reader settings live on this device (the kv-store over SQLite). */
const SETTINGS_KEY = 'library.reader-settings'

/** The debounce every position write waits for, as on the web. */
const PROGRESS_DEBOUNCE_MS = 900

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

function ChromeButton({
  label,
  onPress,
  disabled = false,
  accessibilityLabel,
}: {
  label: string
  onPress: () => void
  disabled?: boolean
  accessibilityLabel?: string
}): JSX.Element {
  const { colors, type, radius, space } = useTheme()

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: space['5xl'],
          minWidth: space['5xl'],
          paddingHorizontal: space.sm,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: radius.md,
        },
        disabled && { opacity: 0.4 },
        pressed && !disabled && { opacity: 0.7 },
      ]}
    >
      <Text
        numberOfLines={1}
        style={{
          color: colors.ink,
          fontFamily: fonts.body,
          fontSize: type.meta.fontSize,
          lineHeight: type.meta.lineHeight,
        }}
      >
        {label}
      </Text>
    </Pressable>
  )
}

/** A sheet: a dimmed scrim the owner can tap away, and a paper panel. */
function Sheet({
  visible,
  title,
  onClose,
  children,
}: {
  visible: boolean
  title: string
  onClose: () => void
  children: ReactNode
}): JSX.Element {
  const { colors, type, radius, space } = useTheme()
  const insets = useSafeAreaInsets()

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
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
            opacity: 0.5,
          }}
        />
        <View
          style={{
            maxHeight: '92%',
            backgroundColor: colors.paper,
            borderTopLeftRadius: radius.xl,
            borderTopRightRadius: radius.xl,
            paddingHorizontal: space.lg,
            paddingTop: space.md,
            paddingBottom: insets.bottom + space.lg,
            gap: space.md,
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
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: space.sm,
            }}
          >
            <Text
              accessibilityRole="header"
              numberOfLines={1}
              style={{
                flexShrink: 1,
                color: colors.ink,
                fontFamily: fonts.display,
                fontSize: type.title.fontSize,
                lineHeight: type.title.lineHeight,
              }}
            >
              {title}
            </Text>
            <ChromeButton label="Close" onPress={onClose} />
          </View>
          {children}
        </View>
      </View>
    </Modal>
  )
}

/* --------------------------------------------------------------- settings -- */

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
  const { colors, type, radius, space } = useTheme()

  const stepButton = (
    glyph: string,
    name: string,
    onPress: () => void,
    disabled: boolean,
  ): JSX.Element => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name} ${label.toLowerCase()}`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        {
          minHeight: space['5xl'],
          minWidth: space['5xl'],
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: radius.md,
          borderWidth: borderWidth.thin,
          borderColor: colors.line,
          backgroundColor: colors.shell,
        },
        disabled && { opacity: 0.4 },
        pressed && !disabled && { opacity: 0.7 },
      ]}
    >
      <Text
        style={{
          color: colors.ink,
          fontFamily: fonts.body,
          fontSize: type.title.fontSize,
          lineHeight: type.title.lineHeight,
        }}
      >
        {glyph}
      </Text>
    </Pressable>
  )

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
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
        {stepButton('−', 'Decrease', onDecrease, decreaseDisabled)}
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
        {stepButton('+', 'Increase', onIncrease, increaseDisabled)}
      </View>
    </View>
  )
}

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
                  fontSize: type.body.fontSize,
                  lineHeight: type.body.lineHeight,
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
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [actionFailure, setActionFailure] = useState<string | null>(null)
  const [noteDraft, setNoteDraft] = useState<{
    locator: Locator
    excerpt: string | null
  } | null>(null)
  const [noteText, setNoteText] = useState('')
  const [noteSaving, setNoteSaving] = useState(false)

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
  const fallbackFractionRef = useRef<number | undefined>(undefined)
  const fallbackAppliedRef = useRef(false)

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
    () => buildDecorations(annotations),
    // The signature above is the change signal; the rows it summarises
    // are only re-read when it changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [annotationsSignature],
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

  /* -------------------------------------------------------------- opening -- */

  useEffect(() => {
    let active = true
    fallbackAppliedRef.current = false
    fallbackFractionRef.current = undefined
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
        const uri = await offlineRef.current.openFile(bookRef.current)
        if (!active) return

        const saved = offlineRef.current.position(bookRef.current.id)
        let initialLocation: Locator | undefined
        if (saved !== null && saved.dialect === 'locator') {
          initialLocation = parseLocator(saved.cfi) ?? undefined
          if (initialLocation === undefined && saved.fraction > 0) {
            fallbackFractionRef.current = saved.fraction
          }
        } else if (saved !== null && saved.fraction > 0) {
          /* a desktop CFI this engine cannot read: land nearest its fraction */
          fallbackFractionRef.current = saved.fraction
        }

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
  }, [book.id, book.format, retryKey])

  /* The server's annotation list, refreshed into the offline copy when the
   * network is there; the stored copy is what an offline open paints. */
  useEffect(() => {
    if (api === null) return
    let active = true
    api
      .listAnnotations(book.id)
      .then((rows) => {
        if (active) return offlineRef.current.rememberAnnotations(book.id, rows)
        return undefined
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
    offlineRef
      .current.saveProgress(bookRef.current.id, pending)
      .catch(() => {
        if (pendingProgressRef.current === null) pendingProgressRef.current = pending
      })
  }, [])

  const handleLocationChange = useCallback(
    (locator: Locator) => {
      currentLocatorRef.current = locator
      setCurrentLocator(locator)

      pendingProgressRef.current = {
        cfi: JSON.stringify(locator),
        dialect: 'locator',
        fraction: fractionForLocator(locator, positionsRef.current.length),
        section: sectionIndexForLocator(positionsRef.current, locator),
        updatedAt: Date.now(),
      }

      if (progressTimerRef.current !== null) clearTimeout(progressTimerRef.current)
      progressTimerRef.current = setTimeout(flushProgress, PROGRESS_DEBOUNCE_MS)
    },
    [flushProgress],
  )

  /* A captured position is flushed on unmount and when the app backgrounds. */
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'background') flushProgress()
    })
    return () => {
      subscription.remove()
      flushProgress()
    }
  }, [flushProgress])

  /* -------------------------------------------------------------- engine -- */

  const handlePublicationReady = useCallback((event: PublicationReadyEvent) => {
    positionsRef.current = event.positions
    setPositions(event.positions)
    setTocLinks(event.tableOfContents)
    setCapabilities(event.capabilities)
    setPublicationReady(true)
    setOpenError(null)

    if (!fallbackAppliedRef.current && fallbackFractionRef.current !== undefined) {
      fallbackAppliedRef.current = true
      const target = nearestPositionToFraction(
        event.positions,
        fallbackFractionRef.current,
      )
      if (target !== undefined) viewRef.current?.goTo(target)
    }
  }, [])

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

  const handleSelectionAction = useCallback((event: SelectionActionEvent) => {
    const draft = selectionDraftForAction(event.actionId)
    if (draft === null) return
    const excerpt = excerptForSelection(event.selectedText)

    /* A note needs words the owner types: hold the selection, open the
       composer, and create it only on Save. A highlight is the tap. */
    if (draft.kind === 'note') {
      setNoteDraft({ locator: event.locator, excerpt: excerpt ?? null })
      setNoteText('')
      return
    }

    offlineRef
      .current.createAnnotation(bookRef.current.id, {
        kind: draft.kind,
        color: draft.color,
        cfi: JSON.stringify(event.locator),
        dialect: 'locator',
        ...(excerpt ? { excerpt } : {}),
        createdAt: Date.now(),
      })
      .catch(() => {
        setActionFailure('The annotation could not be saved on this phone.')
      })
  }, [])

  const closeNoteComposer = useCallback(() => {
    setNoteDraft(null)
    setNoteText('')
    setNoteSaving(false)
  }, [])

  const saveNote = useCallback(async () => {
    const draft = noteDraft
    const text = noteText.trim()
    if (draft === null || text.length === 0) return

    setNoteSaving(true)
    try {
      await offlineRef.current.createAnnotation(bookRef.current.id, {
        kind: 'note',
        color: 'sand',
        cfi: JSON.stringify(draft.locator),
        dialect: 'locator',
        ...(draft.excerpt ? { excerpt: draft.excerpt } : {}),
        note: text,
        createdAt: Date.now(),
      })
      setNoteDraft(null)
      setNoteText('')
    } catch {
      setActionFailure('The note could not be saved on this phone.')
    } finally {
      setNoteSaving(false)
    }
  }, [noteDraft, noteText])

  const handleDecorationActivated = useCallback(
    (event: DecorationActivatedEvent) => {
      const annotation = annotationsRef.current.find(
        (row) => row.id === event.decoration.id,
      )
      if (annotation === undefined) return
      setConfirmingDelete(false)
      setActionFailure(null)
      setSelectedAnnotation(annotation)
    },
    [],
  )

  /* -------------------------------------------------------------- actions -- */

  const goToLocator = useCallback((locator: Locator) => {
    setPanel(null)
    viewRef.current?.goTo(locator)
  }, [])

  const createBookmark = useCallback(() => {
    const locator = currentLocatorRef.current
    if (locator === null) return
    /* one bookmark per place, as on the web reader */
    const cfi = JSON.stringify(locator)
    if (
      annotationsRef.current.some(
        (row) => row.kind === 'bookmark' && row.cfi === cfi,
      )
    ) {
      return
    }
    offlineRef
      .current.createAnnotation(bookRef.current.id, {
        kind: 'bookmark',
        color: 'opal',
        cfi: JSON.stringify(locator),
        dialect: 'locator',
        createdAt: Date.now(),
      })
      .catch(() => {
        setActionFailure('The bookmark could not be saved on this phone.')
      })
  }, [])

  const deleteSelectedAnnotation = useCallback(() => {
    const annotation = selectedAnnotation
    if (annotation === null) return
    offlineRef
      .current.deleteAnnotation(bookRef.current.id, annotation.id, Date.now())
      .then(() => {
        setSelectedAnnotation(null)
        setConfirmingDelete(false)
      })
      .catch(() => {
        setActionFailure('The annotation could not be removed on this phone.')
      })
  }, [selectedAnnotation])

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
          minHeight: space['5xl'],
          paddingHorizontal: space.sm,
        }}
      >
        <ChromeButton
          label="Back"
          accessibilityLabel="Back to the book"
          onPress={() => navigation.goBack()}
        />
        <Text
          numberOfLines={1}
          accessibilityRole="header"
          style={{
            flex: 1,
            color: colors.ink,
            fontFamily: fonts.display,
            fontSize: type.title.fontSize,
            lineHeight: type.title.lineHeight,
            letterSpacing: tracking.snug * type.title.fontSize,
          }}
        >
          {book.title}
        </Text>
        <ChromeButton
          label="Contents"
          accessibilityLabel="Table of contents"
          onPress={() => setPanel('toc')}
        />
        <ChromeButton
          label="Notes"
          accessibilityLabel="Annotations"
          onPress={() => setPanel('annotations')}
        />
        <ChromeButton
          label="Settings"
          accessibilityLabel="Reading settings"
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
        paddingTop: space.xs,
        paddingBottom: insets.bottom + space.xs,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
          minHeight: space['5xl'],
        }}
      >
        <View style={{ flex: 1, gap: space.xs }}>
          <ProgressBar
            value={fraction}
            label={`${formatPercent(fraction)} read`}
          />
          <Text
            accessibilityLiveRegion="polite"
            style={{
              color: colors['ink-soft'],
              fontFamily: fonts.body,
              fontSize: type.caption.fontSize,
              lineHeight: type.caption.lineHeight,
            }}
          >
            {formatPercent(fraction)}
          </Text>
        </View>
        <ChromeButton
          label="Bookmark"
          accessibilityLabel="Bookmark this page"
          disabled={currentLocator === null}
          onPress={createBookmark}
        />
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
            preferences={preferences}
            decorations={decorations}
            selectionActions={selectionAllowed ? SELECTION_ACTIONS : undefined}
            onLocationChange={handleLocationChange}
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

  return (
    <View style={{ flex: 1, backgroundColor: colors.page }}>
      {header}

      {showPdfNotice ? (
        <View
          style={{
            backgroundColor: colors.wash,
            paddingHorizontal: space.lg,
            paddingVertical: space.sm,
          }}
        >
          <Text
            accessibilityRole="alert"
            style={{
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
            paddingHorizontal: space.lg,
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
          <ChromeButton label="Dismiss" onPress={() => setReadError(null)} />
        </View>
      ) : null}

      {actionFailure !== null ? (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: space.sm,
            backgroundColor: colors.wash,
            paddingHorizontal: space.lg,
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
          <ChromeButton label="Dismiss" onPress={() => setActionFailure(null)} />
        </View>
      ) : null}

      {body}
      {footer}

      {/* ---------------------------------------------------------- contents -- */}
      <Sheet
        visible={panel === 'toc'}
        title="Contents"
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
          <ScrollView>
            {tocEntries.map((entry) => (
              <Pressable
                key={entry.key}
                accessibilityRole="button"
                accessibilityLabel={entry.title}
                onPress={() => goToLocator(entry.locator)}
                style={({ pressed }) => [
                  {
                    minHeight: space['5xl'],
                    justifyContent: 'center',
                    paddingVertical: space.sm,
                    paddingLeft: space.lg + entry.depth * space.lg,
                    paddingRight: space.sm,
                  },
                  pressed && { opacity: 0.7 },
                ]}
              >
                <Text
                  numberOfLines={2}
                  style={{
                    color: colors.ink,
                    fontFamily: fonts.body,
                    fontSize: type.body.fontSize,
                    lineHeight: type.body.lineHeight,
                  }}
                >
                  {entry.title}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        )}
      </Sheet>

      {/* ------------------------------------------------------- annotations -- */}
      <Sheet
        visible={panel === 'annotations'}
        title="Annotations"
        onClose={() => setPanel(null)}
      >
        {annotations.length === 0 ? (
          <EmptyState
            compact
            title="No annotations yet"
            description={
              isPdf
                ? PDF_READ_ONLY_NOTICE
                : 'Select a passage to add a highlight or a note.'
            }
          />
        ) : (
          <ScrollView>
            {annotations.map((annotation) => {
              const locator = locatorForAnnotation(annotation)
              const desktop = !isLocatorAnnotation(annotation)
              const label = `${annotationTitle(annotation)}, ${colorLabel(annotation.color)}, ${formatDate(annotation.createdAt)}`
              return (
                <Pressable
                  key={annotation.id}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityHint={
                    desktop
                      ? 'Created on the desktop reader'
                      : 'Goes to this annotation'
                  }
                  accessibilityState={{ disabled: desktop }}
                  disabled={desktop}
                  onPress={() => {
                    if (locator !== null) goToLocator(locator)
                  }}
                  style={({ pressed }) => [
                    {
                      minHeight: space['5xl'],
                      flexDirection: 'row',
                      alignItems: 'flex-start',
                      gap: space.md,
                      paddingVertical: space.md,
                      paddingRight: space.sm,
                    },
                    pressed && !desktop && { opacity: 0.7 },
                  ]}
                >
                  <View
                    accessible={false}
                    importantForAccessibility="no-hide-descendants"
                    style={{
                      width: space.lg,
                      height: space.lg,
                      marginTop: space.xs,
                      borderRadius: radius.sm,
                      borderWidth: borderWidth.thin,
                      borderColor: colors.line,
                      backgroundColor: hexForAnnotationColor(annotation.color),
                    }}
                  />
                  <View style={{ flex: 1, gap: space.xs }}>
                    <Text
                      numberOfLines={3}
                      style={{
                        color: colors.ink,
                        fontFamily: fonts.body,
                        fontSize: type.body.fontSize,
                        lineHeight: type.body.lineHeight,
                      }}
                    >
                      {annotationTitle(annotation)}
                    </Text>
                    {annotation.note ? (
                      <Text
                        numberOfLines={2}
                        style={{
                          color: colors['ink-soft'],
                          fontFamily: fonts.body,
                          fontSize: type.meta.fontSize,
                          lineHeight: type.meta.lineHeight,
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
                      {`${colorLabel(annotation.color)} · ${formatDate(annotation.createdAt)}`}
                      {offline.pending.has(annotation.id) ? ' · Not synced' : ''}
                    </Text>
                    {desktop ? (
                      <Text
                        style={{
                          color: colors['ink-muted'],
                          fontFamily: fonts.body,
                          fontSize: type.caption.fontSize,
                          lineHeight: type.caption.lineHeight,
                        }}
                      >
                        Created on the desktop reader
                      </Text>
                    ) : null}
                  </View>
                </Pressable>
              )
            })}
          </ScrollView>
        )}
      </Sheet>

      {/* ---------------------------------------------------------- settings -- */}
      <Sheet
        visible={panel === 'settings'}
        title="Reading settings"
        onClose={() => setPanel(null)}
      >
        <View style={{ gap: space.lg, paddingVertical: space.sm }}>
          {/* Typography is EPUB-only in Readium; a PDF shows fit instead. */}
          {!isPdf ? (
            <StepperRow
            label="Text size"
            valueLabel={String(settings.fontSize)}
            decreaseDisabled={settings.fontSize <= FONT_SIZE_MIN}
            increaseDisabled={settings.fontSize >= FONT_SIZE_MAX}
            onDecrease={() =>
              updateSettings({ fontSize: settings.fontSize - 1 })
            }
            onIncrease={() =>
              updateSettings({ fontSize: settings.fontSize + 1 })
            }
            />
          ) : null}
          {!isPdf ? (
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
          ) : null}
          <ChoiceRow
            label="Theme"
            value={settings.theme}
            choices={[
              { value: 'light', label: 'Light' },
              { value: 'sepia', label: 'Sepia' },
              { value: 'dark', label: 'Dark' },
            ]}
            onPick={(theme) => updateSettings({ theme })}
          />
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
      <Sheet visible={noteDraft !== null} title="Note" onClose={closeNoteComposer}>
        <View style={{ gap: space.md, paddingVertical: space.sm }}>
          {noteDraft?.excerpt ? (
            <Text
              numberOfLines={4}
              style={{
                color: colors['ink-muted'],
                fontFamily: fonts.display,
                fontSize: type.meta.fontSize,
                lineHeight: type.meta.lineHeight,
              }}
            >
              {noteDraft.excerpt}
            </Text>
          ) : null}
          <TextInput
            value={noteText}
            onChangeText={setNoteText}
            multiline
            autoFocus
            accessibilityLabel="Note"
            placeholder="Write a note"
            placeholderTextColor={colors['ink-muted']}
            style={{
              minHeight: 96,
              maxHeight: 220,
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
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            <View style={{ flex: 1 }}>
              <Button label="Cancel" variant="secondary" onPress={closeNoteComposer} />
            </View>
            <View style={{ flex: 1 }}>
              <Button
                label="Save note"
                pending={noteSaving}
                disabled={noteSaving || noteText.trim().length === 0}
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
        onClose={() => {
          setSelectedAnnotation(null)
          setConfirmingDelete(false)
        }}
      >
        {selectedAnnotation !== null ? (
          <View style={{ gap: space.md, paddingVertical: space.sm }}>
            <Text
              style={{
                color: colors.ink,
                fontFamily: fonts.body,
                fontSize: type.body.fontSize,
                lineHeight: type.body.lineHeight,
              }}
            >
              {annotationTitle(selectedAnnotation)}
            </Text>
            {selectedAnnotation.note ? (
              <Text
                style={{
                  color: colors['ink-soft'],
                  fontFamily: fonts.body,
                  fontSize: type.body.fontSize,
                  lineHeight: type.body.lineHeight,
                }}
              >
                {selectedAnnotation.note}
              </Text>
            ) : null}
            <Text
              style={{
                color: colors['ink-muted'],
                fontFamily: fonts.body,
                fontSize: type.meta.fontSize,
                lineHeight: type.meta.lineHeight,
              }}
            >
              {`${colorLabel(selectedAnnotation.color)} · ${formatDate(selectedAnnotation.createdAt)}`}
            </Text>
            {!isLocatorAnnotation(selectedAnnotation) ? (
              <Text
                style={{
                  color: colors['ink-muted'],
                  fontFamily: fonts.body,
                  fontSize: type.meta.fontSize,
                  lineHeight: type.meta.lineHeight,
                }}
              >
                Created on the desktop reader
              </Text>
            ) : null}
            {confirmingDelete ? (
              <View style={{ gap: space.md }}>
                <Text
                  accessibilityRole="alert"
                  style={{
                    color: colors.ink,
                    fontFamily: fonts.body,
                    fontSize: type.body.fontSize,
                    lineHeight: type.body.lineHeight,
                  }}
                >
                  Delete this annotation? It will be removed on this phone and
                  on the server when it next syncs.
                </Text>
                <View style={{ flexDirection: 'row', gap: space.sm }}>
                  <View style={{ flex: 1 }}>
                    <Button
                      label="Cancel"
                      variant="secondary"
                      onPress={() => setConfirmingDelete(false)}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button
                      label="Confirm delete"
                      variant="danger"
                      onPress={deleteSelectedAnnotation}
                    />
                  </View>
                </View>
              </View>
            ) : (
              <Button
                label="Delete annotation"
                variant="danger"
                onPress={() => setConfirmingDelete(true)}
              />
            )}
          </View>
        ) : null}
      </Sheet>
    </View>
  )
}
