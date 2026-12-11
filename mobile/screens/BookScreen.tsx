/*
 * Book — one book, its jacket, its position and the two things to do with it.
 *
 * The route carries the id and nothing else: positions and annotations are
 * keyed by it (ADR-0040), so the screen fetches the detail and asks the offline
 * store for a newer local position before falling back to the server's.
 *
 * AZW3 imports and lists like any other book but cannot be read on Android;
 * the button to save it is gone and the sentence says why, instead of hiding
 * the format or offering a file that would open as nothing.
 */
import { useCallback, useEffect, useLayoutEffect, useState, type JSX } from 'react'
import { ActivityIndicator, ScrollView, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { genreLabel, type BookDetail } from '../../shared/books.ts'
import { libraryErrorMessage } from '../lib/api'
import { useOffline } from '../lib/offline/provider'
import { useRootNavigation, useRootRoute } from '../lib/navigation'
import { useApi } from '../lib/session'
import { AZW3_NOT_READABLE } from '../reader/ReaderRoute'
import { fonts } from '../theme/fonts'
import { borderWidth, tracking, useTheme } from '../theme'
import { Badge } from '../components/Badge'
import { BookCover } from '../components/BookCover'
import { Button } from '../components/Button'
import { ErrorState } from '../components/ErrorState'
import { ProgressBar } from '../components/ProgressBar'
import { SectionHeading } from '../components/SectionHeading'
import { formatBytes, formatDate, formatPercent } from '../components/format'

/** The detail panel's jacket: the drawer draws 128, the phone gives it a little more. */
const BOOK_COVER_WIDTH = 132

function DetailRow({ label, children }: { label: string; children: JSX.Element | string }): JSX.Element {
  const { colors, type, space } = useTheme()

  return (
    <View style={{ gap: space.xs }}>
      <Text
        style={{
          color: colors['ink-muted'],
          fontFamily: fonts.body,
          fontSize: type.eyebrow.fontSize,
          lineHeight: type.eyebrow.lineHeight,
          letterSpacing: tracking.eyebrow * type.eyebrow.fontSize,
          textTransform: 'uppercase',
        }}
      >
        {label}
      </Text>
      {typeof children === 'string' ? (
        <Text
          style={{
            color: colors.ink,
            fontFamily: fonts.body,
            fontSize: type.body.fontSize,
            lineHeight: type.body.lineHeight,
          }}
        >
          {children}
        </Text>
      ) : (
        children
      )}
    </View>
  )
}

export function BookScreen(): JSX.Element {
  const { bookId } = useRootRoute<'Book'>().params
  const { colors, type, radius, space } = useTheme()
  const api = useApi()
  const offline = useOffline()
  const navigation = useRootNavigation()
  const insets = useSafeAreaInsets()

  const [book, setBook] = useState<BookDetail | null>(null)
  const [failure, setFailure] = useState<string | null>(null)
  const [retryKey, setRetryKey] = useState(0)

  const [saveBusy, setSaveBusy] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setFailure(null)

    api
      .getBook(bookId)
      .then((detail) => {
        if (!active) return
        setBook(detail)
      })
      .catch((error: unknown) => {
        if (!active) return
        setFailure(libraryErrorMessage(error))
      })

    return () => {
      active = false
    }
  }, [api, bookId, retryKey])

  useLayoutEffect(() => {
    navigation.setOptions({ title: book?.title.trim() || 'Book' })
  }, [navigation, book?.title])

  const retry = useCallback(() => {
    setRetryKey((current) => current + 1)
  }, [])

  const localPosition = offline.position(bookId)
  const fraction = localPosition?.fraction ?? book?.progress ?? 0
  const saved = offline.saved.has(bookId)

  async function toggleSaved() {
    if (book === null || saveBusy) return

    setSaveBusy(true)
    setSaveError(null)
    try {
      if (saved) {
        await offline.remove(book.id)
      } else {
        await offline.save(book)
      }
    } catch {
      setSaveError(
        saved
          ? 'Could not remove this book from the phone. Try again.'
          : 'Could not save this book on the phone. Check the server and try again.',
      )
    } finally {
      setSaveBusy(false)
    }
  }

  if (book === null) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors.canvas,
          justifyContent: 'center',
          padding: space.lg,
        }}
      >
        {failure === null ? (
          <View style={{ alignItems: 'center', gap: space.md }}>
            <ActivityIndicator color={colors.accent} accessibilityLabel="Loading the book" />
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
        ) : (
          <ErrorState
            message={failure}
            onRetry={retry}
            title="The book could not load"
          />
        )}
      </View>
    )
  }

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.canvas }}
      contentContainerStyle={{
        padding: space.lg,
        paddingBottom: insets.bottom + space['4xl'],
        gap: space['2xl'],
      }}
    >
      <View style={{ flexDirection: 'row', gap: space.lg }}>
        <BookCover book={book} width={BOOK_COVER_WIDTH} />

        <View style={{ flex: 1, gap: space.md }}>
          <View style={{ gap: space.xs }}>
            <Text
              style={{
                color: colors.ink,
                fontFamily: fonts.display,
                fontSize: type.title.fontSize,
                lineHeight: type.title.lineHeight,
                letterSpacing: tracking.snug * type.title.fontSize,
              }}
            >
              {book.title}
            </Text>
            <Text
              style={{
                color: colors['ink-soft'],
                fontFamily: fonts.body,
                fontSize: type.meta.fontSize,
                lineHeight: type.meta.lineHeight,
              }}
            >
              {book.authors.length > 0 ? book.authors.join(', ') : 'Unknown author'}
            </Text>
          </View>

          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
            {book.genres.map((name) => (
              <Badge key={name}>{genreLabel(name)}</Badge>
            ))}
            <Badge variant="format">{book.format}</Badge>
            <Badge>{formatBytes(book.size)}</Badge>
          </View>

          {book.needsReview ? (
            <Text
              style={{
                color: colors.danger,
                fontFamily: fonts.body,
                fontSize: type.meta.fontSize,
                lineHeight: type.meta.lineHeight,
              }}
            >
              The file did not carry a title or an author.
            </Text>
          ) : null}
        </View>
      </View>

      <View
        style={{
          gap: space.sm,
          padding: space.md,
          backgroundColor: colors.paper,
          borderWidth: borderWidth.thin,
          borderColor: colors.line,
          borderRadius: radius.lg,
        }}
      >
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'baseline',
            justifyContent: 'space-between',
            gap: space.sm,
          }}
        >
          <Text
            style={{
              color: colors['ink-soft'],
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            {fraction > 0 ? 'Your position' : 'Not started'}
          </Text>
          <Text
            style={{
              color: colors.ink,
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            {formatPercent(fraction)} read
          </Text>
        </View>
        <ProgressBar value={fraction} label={`${formatPercent(fraction)} read`} />
      </View>

      <View style={{ gap: space.md }}>
        <Button
          label={fraction > 0 ? 'Continue reading' : 'Read'}
          onPress={() => navigation.navigate('Reader', { bookId })}
          accessibilityHint="Opens the reader"
        />

        {book.format === 'azw3' ? (
          <View
            style={{
              padding: space.md,
              borderRadius: radius.md,
              borderWidth: borderWidth.thin,
              borderColor: colors.line,
              backgroundColor: colors.wash,
            }}
          >
            <Text
              style={{
                color: colors['ink-soft'],
                fontFamily: fonts.body,
                fontSize: type.meta.fontSize,
                lineHeight: type.meta.lineHeight,
              }}
            >
              {AZW3_NOT_READABLE}
            </Text>
          </View>
        ) : (
          <Button
            label={saved ? 'Remove from this phone' : 'Save for offline'}
            variant="secondary"
            pending={saveBusy}
            disabled={!offline.ready}
            onPress={() => {
              void toggleSaved()
            }}
            accessibilityHint={
              saved
                ? 'Removes the downloaded book from this phone'
                : 'Downloads the book so it opens without a network'
            }
          />
        )}

        <View
          accessibilityLiveRegion="polite"
          style={{ flexDirection: 'row', alignItems: 'center', gap: space.sm }}
        >
          {saveBusy ? (
            <ActivityIndicator color={colors.accent} accessibilityLabel="Working" />
          ) : null}
          <Text
            style={{
              color: saveError === null ? colors['ink-muted'] : colors.danger,
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            {saveError ??
              (saved
                ? 'Saved on this phone'
                : book.format === 'azw3'
                  ? 'This format stays on the server'
                  : 'Not saved on this phone')}
          </Text>
        </View>
      </View>

      <View style={{ gap: space.lg }}>
        <SectionHeading title="Details" />
        <DetailRow label="Language">{book.language?.trim() || 'Not recorded'}</DetailRow>
        <DetailRow label="Added">{formatDate(book.addedAt)}</DetailRow>
        <DetailRow label="File">{book.originalName}</DetailRow>
        <DetailRow label="Subjects">
          {book.subjects.length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.xs }}>
              {book.subjects.map((subject) => (
                <Badge key={subject}>{subject}</Badge>
              ))}
            </View>
          ) : (
            <Text
              style={{
                color: colors['ink-muted'],
                fontFamily: fonts.body,
                fontSize: type.meta.fontSize,
                lineHeight: type.meta.lineHeight,
              }}
            >
              None imported.
            </Text>
          )}
        </DetailRow>
      </View>
    </ScrollView>
  )
}
