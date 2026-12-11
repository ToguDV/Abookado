/*
 * The reader route: one book id in, the right engine treatment out.
 *
 * The decision is the book's format, and it is made here so no screen has to
 * repeat it:
 *
 * - **EPUB and PDF** are `react-native-readium`'s: the native reader in
 *   `./ReaderScreen`, whose positions are Readium locators, so a write
 *   carries `dialect: 'locator'` (`shared/reader.ts`).
 * - **AZW3 is not readable on Android.** The file imports and lists like any
 *   other book, and this screen says so instead of opening a blank page. The
 *   desktop app still reads it.
 *
 * The detail comes from the API; when the server cannot be reached, the
 * offline catalogue copy this phone already holds stands in, so a saved
 * book still opens on a dead network.
 */
import { useEffect, useState, type JSX } from 'react'
import { Text, View } from 'react-native'
import type { BookDetail } from '../../shared/books.ts'
import { Button } from '../components/Button'
import { libraryErrorMessage } from '../lib/api'
import { useRootNavigation } from '../lib/navigation'
import { useOffline } from '../lib/offline/provider'
import { useApi } from '../lib/session'
import { useTheme } from '../theme'
import { ReaderScreen } from './ReaderScreen'

export type ReaderRouteProps = {
  bookId: number
}

/** The one sentence this route must never lose. */
export const AZW3_NOT_READABLE = 'AZW3 can only be read on the desktop app'

export function ReaderRoute({ bookId }: ReaderRouteProps): JSX.Element {
  const { colors, type, space } = useTheme()
  const api = useApi()
  const offline = useOffline()
  const navigation = useRootNavigation()
  const [book, setBook] = useState<BookDetail | null>(null)
  const [failure, setFailure] = useState<string | null>(null)

  useEffect(() => {
    let active = true

    api
      .getBook(bookId)
      .then((detail) => {
        if (active) setBook(detail)
      })
      .catch((error: unknown) => {
        if (!active) return
        /* No server: the catalogue copy is enough to open a saved book. */
        const local = offline.catalogue().find((row) => row.id === bookId)
        if (local !== undefined) {
          setBook({
            ...local,
            originalName: '',
            language: null,
            updatedAt: local.addedAt,
          })
          return
        }
        setFailure(libraryErrorMessage(error))
      })

    return () => {
      active = false
    }
    // The offline catalogue is a fallback read at failure time, not a trigger.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, bookId])

  if (book !== null && book.format !== 'azw3') {
    return <ReaderScreen book={book} />
  }

  const message =
    failure ??
    (book === null ? 'Opening the book…' : AZW3_NOT_READABLE)

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: colors.page,
        padding: space.xl,
        justifyContent: 'center',
        gap: space.md,
      }}
    >
      <Text
        style={{ color: colors.ink, fontSize: type.subtitle.fontSize, lineHeight: type.subtitle.lineHeight }}
      >
        {book?.title ?? 'Reader'}
      </Text>
      <Text
        accessibilityRole="alert"
        style={{ color: colors['ink-soft'], fontSize: type.body.fontSize, lineHeight: type.body.lineHeight }}
      >
        {message}
      </Text>
      {book !== null ? (
        <Button
          label="Back"
          variant="secondary"
          onPress={() => navigation.goBack()}
          accessibilityHint="Returns to the book"
        />
      ) : null}
    </View>
  )
}
