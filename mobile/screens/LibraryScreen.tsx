/*
 * Library — the shelf the owner actually opens.
 *
 * The masthead and the search field are the sheet's library page translated to
 * a phone: an eyebrow, a display title, the signed-in name, and one control
 * that holds the format chips, the genre row, the Added/Reading pair and the
 * grid. The server owns the query (ADR-0039), so search and filters travel in
 * `GET /api/books` and an offline snapshot is filtered here only when there is
 * no server to ask.
 *
 * Every fetch carries a request id. A slow answer to "fic" cannot overwrite the
 * fast answer to "fiction": the newest request is the only one allowed to set
 * state.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
} from 'react'
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import {
  FINISHED_FRACTION,
  GENRES,
  genreLabel,
  type BookFormat,
  type BookListQuery,
  type BookSort,
  type BookSummary,
  type Genre,
} from '../../shared/books.ts'
import { libraryErrorMessage } from '../lib/api'
import { useOffline } from '../lib/offline/provider'
import { useRootNavigation } from '../lib/navigation'
import { useApi, useSession } from '../lib/session'
import { fonts } from '../theme/fonts'
import { borderWidth, tracking, useTheme } from '../theme'
import { Badge } from '../components/Badge'
import { BookCover } from '../components/BookCover'
import { Button } from '../components/Button'
import { EmptyState } from '../components/EmptyState'
import { ErrorState } from '../components/ErrorState'
import { FilterChip } from '../components/FilterChip'
import { ProgressBar } from '../components/ProgressBar'
import { SearchField } from '../components/SearchField'
import { SectionHeading } from '../components/SectionHeading'
import { formatCount, formatPercent } from '../components/format'

/** The page the server is asked for; the brief's number, not a layout size. */
const PAGE_SIZE = 24
const RAIL_LIMIT = 12
/** The rail's jacket, exactly as the brief draws it. */
const RAIL_COVER_WIDTH = 96
/** Below this viewport width two jackets fit; above it three do. */
const TWO_COLUMN_MAX = 600
const NARROW_COLUMNS = 2
const WIDE_COLUMNS = 3
const SKELETON_ROWS = 2

type FormatFilter = 'all' | BookFormat
type GenreFilter = 'all' | Genre

const FORMAT_FILTERS: ReadonlyArray<{ value: FormatFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'epub', label: 'EPUB' },
  { value: 'pdf', label: 'PDF' },
  { value: 'azw3', label: 'AZW3' },
]

const SORT_FILTERS: ReadonlyArray<{ value: BookSort; label: string }> = [
  { value: 'added', label: 'Added' },
  { value: 'reading', label: 'Reading' },
]

function authorsOf(book: BookSummary): string {
  return book.authors.length > 0 ? book.authors.join(', ') : 'Unknown author'
}

/** The same folded haystack the catalogue search reads, built client-side. */
function matchesSnapshot(
  book: BookSummary,
  q: string,
  format: FormatFilter,
  genre: GenreFilter,
): boolean {
  if (format !== 'all' && book.format !== format) return false
  if (genre !== 'all' && !book.genres.includes(genre)) return false

  const needle = q.trim().toLocaleLowerCase()
  if (needle === '') return true

  const haystack = [
    book.title,
    ...book.authors,
    ...book.subjects,
    ...book.genres.map((name) => genreLabel(name)),
  ]
    .join(' ')
    .toLocaleLowerCase()

  return haystack.includes(needle)
}

/** A snapshot is newest-first; the reading shelf orders by the last capture. */
function orderSnapshot(books: BookSummary[], sort: BookSort): BookSummary[] {
  if (sort === 'added') return books

  return books
    .filter(
      (book) =>
        book.progress !== null &&
        book.progress < FINISHED_FRACTION &&
        book.lastReadAt !== null,
    )
    .sort((left, right) => (right.lastReadAt ?? 0) - (left.lastReadAt ?? 0))
}

function genresCarried(books: BookSummary[]): Genre[] {
  return GENRES.filter((name) => books.some((book) => book.genres.includes(name)))
}

/**
 * Whether a query is the whole shelf rather than a slice of it: only then is
 * the last page's answer authoritative for the catalogue copy (ADR-0079).
 */
function isWholeLibrary(query: BookListQuery): boolean {
  return (
    query.q === undefined &&
    query.format === undefined &&
    query.genre === undefined &&
    (query.sort ?? 'added') === 'added'
  )
}

/** The masthead: the sheet's eyebrow, display title and signed-in line. */
function Masthead({
  username,
  onSettings,
}: {
  username: string | null
  onSettings: () => void
}): JSX.Element {
  const { colors, type, space } = useTheme()
  const insets = useSafeAreaInsets()

  return (
    <View
      style={{
        paddingTop: insets.top + space.sm,
        paddingHorizontal: space.lg,
        paddingBottom: space.md,
        backgroundColor: colors.canvas,
        borderBottomWidth: borderWidth.thin,
        borderBottomColor: colors.line,
        flexDirection: 'row',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: space.md,
      }}
    >
      <View style={{ flex: 1 }}>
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
          Your library
        </Text>
        <Text
          accessibilityRole="header"
          style={{
            color: colors.ink,
            fontFamily: fonts.display,
            fontSize: type.display.fontSize,
            lineHeight: type.display.lineHeight,
            letterSpacing: tracking.tight * type.display.fontSize,
          }}
        >
          Books
        </Text>
        <Text
          numberOfLines={1}
          style={{
            color: colors['ink-soft'],
            fontFamily: fonts.body,
            fontSize: type.meta.fontSize,
            lineHeight: type.meta.lineHeight,
          }}
        >
          {username === null ? 'Your shelf' : `Signed in as ${username}`}
        </Text>
      </View>

      <Button
        label="Settings"
        variant="secondary"
        onPress={onSettings}
        accessibilityHint="Opens the server, the account and the saved books"
        style={{ marginTop: space.xs }}
      />
    </View>
  )
}

function SkeletonShelf({
  coverWidth,
  columns,
}: {
  coverWidth: number
  columns: number
}): JSX.Element {
  const { colors, radius, space } = useTheme()

  return (
    <View
      accessible
      accessibilityLabel="Loading your library"
      accessibilityRole="progressbar"
      style={{ gap: space['2xl'] }}
    >
      {Array.from({ length: SKELETON_ROWS }, (_, row) => (
        <View key={row} style={{ flexDirection: 'row', gap: space.lg }}>
          {Array.from({ length: columns }, (_, column) => (
            <View key={column} style={{ width: coverWidth }}>
              <View
                style={{
                  width: coverWidth,
                  height: coverWidth * 1.5,
                  borderRadius: radius.sm,
                  borderWidth: borderWidth.thin,
                  borderColor: colors.line,
                  backgroundColor: colors.paper,
                }}
              />
              <View
                style={{
                  marginTop: space.sm,
                  height: space.sm,
                  width: '80%',
                  borderRadius: radius.full,
                  backgroundColor: colors.line,
                }}
              />
              <View
                style={{
                  marginTop: space.xs,
                  height: space.sm,
                  width: '55%',
                  borderRadius: radius.full,
                  backgroundColor: colors.line,
                }}
              />
            </View>
          ))}
        </View>
      ))}
    </View>
  )
}

function BookTile({
  book,
  width,
  onPress,
}: {
  book: BookSummary
  width: number
  onPress: () => void
}): JSX.Element {
  const { colors, type, space } = useTheme()

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${book.title}, ${authorsOf(book)}`}
      accessibilityHint="Opens the book"
      onPress={onPress}
      style={({ pressed }) => [{ width }, pressed && { opacity: 0.85 }]}
    >
      <BookCover book={book} width={width} />
      <Text
        numberOfLines={2}
        style={{
          marginTop: space.sm,
          color: colors.ink,
          fontFamily: fonts.display,
          fontSize: type.meta.fontSize,
          lineHeight: type.meta.lineHeight,
        }}
      >
        {book.title}
      </Text>
      <Text
        numberOfLines={1}
        style={{
          color: colors['ink-muted'],
          fontFamily: fonts.body,
          fontSize: type.caption.fontSize,
          lineHeight: type.caption.lineHeight,
        }}
      >
        {authorsOf(book)}
      </Text>
    </Pressable>
  )
}

function ContinueCard({
  book,
  onPress,
}: {
  book: BookSummary
  onPress: () => void
}): JSX.Element {
  const { colors, type, space } = useTheme()
  const fraction = book.progress ?? 0

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Continue ${book.title}, ${formatPercent(fraction)} read`}
      onPress={onPress}
      style={({ pressed }) => [
        { width: RAIL_COVER_WIDTH, gap: space.sm },
        pressed && { opacity: 0.85 },
      ]}
    >
      <BookCover book={book} width={RAIL_COVER_WIDTH} />
      <Text
        numberOfLines={2}
        style={{
          color: colors.ink,
          fontFamily: fonts.display,
          fontSize: type.meta.fontSize,
          lineHeight: type.meta.lineHeight,
        }}
      >
        {book.title}
      </Text>
      <Text
        numberOfLines={1}
        style={{
          color: colors['ink-muted'],
          fontFamily: fonts.body,
          fontSize: type.caption.fontSize,
          lineHeight: type.caption.lineHeight,
        }}
      >
        {authorsOf(book)}
      </Text>
      <ProgressBar value={fraction} label={`${formatPercent(fraction)} read`} />
      <Text
        style={{
          color: colors['ink-soft'],
          fontFamily: fonts.body,
          fontSize: type.caption.fontSize,
          lineHeight: type.caption.lineHeight,
        }}
      >
        {formatPercent(fraction)} read
      </Text>
    </Pressable>
  )
}

export function LibraryScreen(): JSX.Element {
  const { colors, type, radius, space } = useTheme()
  const { user } = useSession()
  const api = useApi()
  const offline = useOffline()
  const navigation = useRootNavigation()
  const { width: windowWidth } = useWindowDimensions()
  const insets = useSafeAreaInsets()

  useLayoutEffect(() => {
    navigation.setOptions({ headerShown: false })
  }, [navigation])

  const [search, setSearch] = useState('')
  const [searchReset, setSearchReset] = useState(0)
  const [format, setFormat] = useState<FormatFilter>('all')
  const [genre, setGenre] = useState<GenreFilter>('all')
  const [sort, setSort] = useState<BookSort>('added')

  const [books, setBooks] = useState<BookSummary[]>([])
  const [rail, setRail] = useState<BookSummary[]>([])
  const [facets, setFacets] = useState<Genre[]>([])
  const [total, setTotal] = useState(0)
  const [cursor, setCursor] = useState<string | null>(null)

  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [moreError, setMoreError] = useState<string | null>(null)
  const [offlineShelf, setOfflineShelf] = useState(false)
  const [refreshKey, setRefreshKey] = useState(0)

  /* The offline context changes whenever its store does; a fetch must read the
     newest snapshot on failure without re-running on every store write. */
  const offlineRef = useRef(offline)
  useEffect(() => {
    offlineRef.current = offline
  }, [offline])

  /* Only the newest request may write the shelf. */
  const requestRef = useRef(0)

  /* The ids a whole-library walk has answered, page by page. A search or a
   * chip answers a subset, so its walk is `null` and can never prune; only a
   * walk that reached its last page is authoritative (ADR-0079). */
  const walkRef = useRef<number[] | null>(null)

  const listQuery = useMemo<BookListQuery>(
    () => ({
      ...(search === '' ? {} : { q: search }),
      ...(format === 'all' ? {} : { format }),
      ...(genre === 'all' ? {} : { genre }),
      sort,
    }),
    [search, format, genre, sort],
  )

  useEffect(() => {
    const id = ++requestRef.current
    walkRef.current = isWholeLibrary(listQuery) ? [] : null
    setLoading(true)
    setLoadingMore(false)
    setError(null)
    setMoreError(null)

    api
      .listBooks({ ...listQuery, limit: PAGE_SIZE })
      .then((page) => {
        if (id !== requestRef.current) return
        setBooks(page.books)
        setCursor(page.nextCursor)
        setTotal(page.total)
        setFacets(page.genres)
        setOfflineShelf(false)
        setError(null)
        const walk = walkRef.current
        if (walk !== null) walk.push(...page.books.map((book) => book.id))
        void offlineRef.current
          .rememberCatalogue(
            page.books,
            walk !== null && page.nextCursor === null ? [...walk] : undefined,
          )
          .catch(() => {})
      })
      .catch((failure: unknown) => {
        if (id !== requestRef.current) return

        /* A dead network is not an empty shelf: the last catalogue paints
           instead, filtered here because there is no server to filter it. */
        const snapshot = offlineRef.current.catalogue()
        if (snapshot.length > 0) {
          const visible = snapshot.filter((book) =>
            matchesSnapshot(book, search, format, genre),
          )
          const ordered = orderSnapshot(visible, sort)
          setBooks(ordered)
          setFacets(genresCarried(ordered))
          setTotal(ordered.length)
          setCursor(null)
          setOfflineShelf(true)
          setError(null)
        } else {
          setBooks([])
          setFacets([])
          setTotal(0)
          setCursor(null)
          setError(libraryErrorMessage(failure))
        }
      })
      .finally(() => {
        if (id !== requestRef.current) return
        setLoading(false)
        setRefreshing(false)
      })
  }, [api, listQuery, refreshKey])

  /* The rail is about resuming, not about the grid: filters hide it. */
  const railVisible = search === '' && format === 'all' && genre === 'all'

  useEffect(() => {
    if (!railVisible) {
      setRail([])
      return
    }

    let active = true
    api
      .listBooks({ sort: 'reading', limit: RAIL_LIMIT })
      .then((page) => {
        if (active) setRail(page.books)
      })
      .catch(() => {
        /* the shelf is still usable; an empty rail is the honest fallback */
        if (active) setRail([])
      })

    return () => {
      active = false
    }
  }, [api, railVisible, refreshKey])

  const loadMore = useCallback(async () => {
    if (cursor === null || loading || loadingMore || offlineShelf) return

    const id = requestRef.current
    setLoadingMore(true)
    setMoreError(null)

    try {
      const page = await api.listBooks({ ...listQuery, limit: PAGE_SIZE, cursor })
      if (id !== requestRef.current) return

      setBooks((previous) => {
        const seen = new Set(previous.map((book) => book.id))
        return [...previous, ...page.books.filter((book) => !seen.has(book.id))]
      })
      setCursor(page.nextCursor)
      setTotal(page.total)
      setFacets(page.genres)
      const walk = walkRef.current
      if (walk !== null) walk.push(...page.books.map((book) => book.id))
      void offlineRef.current
        .rememberCatalogue(
          page.books,
          walk !== null && page.nextCursor === null ? [...walk] : undefined,
        )
        .catch(() => {})
    } catch (failure) {
      if (id === requestRef.current) setMoreError(libraryErrorMessage(failure))
    } finally {
      if (id === requestRef.current) setLoadingMore(false)
    }
  }, [api, cursor, listQuery, loading, loadingMore, offlineShelf])

  const refreshOffline = offline.refresh

  const handleRefresh = useCallback(() => {
    setRefreshing(true)
    void refreshOffline()
      .catch(() => {
        /* the refetch below is the part that matters; a store read may fail */
      })
      .finally(() => {
        setRefreshKey((current) => current + 1)
      })
  }, [refreshOffline])

  const retry = useCallback(() => {
    setRefreshKey((current) => current + 1)
  }, [])

  const clearFilters = useCallback(() => {
    setSearch('')
    setSearchReset((current) => current + 1)
    setFormat('all')
    setGenre('all')
  }, [])

  const hasFilters = search !== '' || format !== 'all' || genre !== 'all'

  const genreItems = useMemo(() => {
    const carried = new Set<Genre>(facets)
    for (const book of books) {
      for (const name of book.genres) carried.add(name)
    }
    /* an active genre stays in the row even when this page carries none: a
       chip that vanished would leave no way to unset it */
    if (genre !== 'all') carried.add(genre)

    return GENRES.filter((name) => carried.has(name))
  }, [books, facets, genre])

  const columns = windowWidth < TWO_COLUMN_MAX ? NARROW_COLUMNS : WIDE_COLUMNS
  const gutter = space.lg
  const coverWidth = Math.floor(
    (windowWidth - gutter * 2 - gutter * (columns - 1)) / columns,
  )

  const loadedCount = books.length
  const countText =
    error !== null && loadedCount === 0
      ? 'The shelf could not load'
      : loading
        ? loadedCount === 0
          ? 'Opening your shelf…'
          : 'Updating the shelf…'
        : loadedCount < total
          ? `${loadedCount} of ${formatCount(total, 'book', 'books')}`
          : formatCount(total, 'book', 'books')

  const savedCount = offline.saved.size

  const listHeader = (
    <View style={{ gap: space.lg, paddingTop: space.lg }}>
      <SearchField
        value={search}
        onChange={setSearch}
        resetKey={searchReset}
        placeholder="Search title or author"
        accessibilityLabel="Search your library"
      />

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.sm }}>
        {FORMAT_FILTERS.map((item) => (
          <FilterChip
            key={item.value}
            label={item.label}
            selected={format === item.value}
            onPress={() => setFormat(item.value)}
          />
        ))}
      </View>

      {genreItems.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ gap: space.sm, paddingRight: space.lg }}
        >
          <FilterChip
            label="All genres"
            selected={genre === 'all'}
            onPress={() => setGenre('all')}
          />
          {genreItems.map((name) => (
            <FilterChip
              key={name}
              label={genreLabel(name)}
              selected={genre === name}
              onPress={() => setGenre(name)}
            />
          ))}
        </ScrollView>
      ) : null}

      <View style={{ flexDirection: 'row', gap: space.sm }}>
        {SORT_FILTERS.map((item) => (
          <FilterChip
            key={item.value}
            label={item.label}
            selected={sort === item.value}
            onPress={() => setSort(item.value)}
          />
        ))}
      </View>

      {offlineShelf ? (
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
            accessibilityLiveRegion="polite"
            style={{
              color: colors['ink-soft'],
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            Offline — showing the last catalogue
          </Text>
        </View>
      ) : null}

      {railVisible && rail.length > 0 ? (
        <View style={{ gap: space.md }}>
          <SectionHeading title="Continue reading" />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{ gap: space.md, paddingRight: space.lg }}
          >
            {rail.map((book) => (
              <ContinueCard
                key={book.id}
                book={book}
                onPress={() => navigation.navigate('Book', { bookId: book.id })}
              />
            ))}
          </ScrollView>
        </View>
      ) : null}

      <View style={{ gap: space.xs }}>
        <SectionHeading
          title={sort === 'reading' ? 'Reading now' : 'All books'}
          trailing={
            offline.pendingCount > 0 ? (
              <Badge variant="accent">Not synced</Badge>
            ) : undefined
          }
        />
        <Text
          accessibilityLiveRegion="polite"
          style={{
            color: colors['ink-muted'],
            fontFamily: fonts.body,
            fontSize: type.meta.fontSize,
            lineHeight: type.meta.lineHeight,
          }}
        >
          {countText}
          {savedCount > 0 ? ` · ${savedCount} saved on this phone` : ''}
        </Text>
      </View>
    </View>
  )

  const empty = loading ? (
    <SkeletonShelf coverWidth={coverWidth} columns={columns} />
  ) : error !== null ? (
    <ErrorState message={error} onRetry={retry} title="The library could not load" />
  ) : sort === 'reading' && !hasFilters ? (
    <EmptyState
      title="Nothing in progress"
      description="Books you start reading appear here, in the order you last read them."
    />
  ) : !hasFilters ? (
    <EmptyState
      title="Your shelf is empty"
      description="Books you add with the desktop app appear here. Pull down to refresh when the server has new ones."
    />
  ) : (
    <EmptyState
      title="No books match"
      description={
        search === ''
          ? 'No book in the library matches these filters.'
          : `Nothing matches “${search}” with these filters.`
      }
      action={<Button label="Clear filters" variant="secondary" onPress={clearFilters} />}
    />
  )

  const footer = loadingMore ? (
    <View style={{ paddingVertical: space.xl, alignItems: 'center' }}>
      <ActivityIndicator color={colors.accent} accessibilityLabel="Loading more books" />
    </View>
  ) : moreError !== null ? (
    <View style={{ paddingVertical: space.md, alignItems: 'center', gap: space.sm }}>
      <Text
        accessibilityRole="alert"
        style={{
          color: colors.danger,
          fontFamily: fonts.body,
          fontSize: type.meta.fontSize,
          lineHeight: type.meta.lineHeight,
          textAlign: 'center',
        }}
      >
        {moreError}
      </Text>
      <Button label="Try again" variant="secondary" onPress={() => void loadMore()} />
    </View>
  ) : null

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <Masthead
        username={user?.username ?? null}
        onSettings={() => navigation.navigate('Settings')}
      />

      <FlatList
        key={`grid-${columns}`}
        data={loading && books.length === 0 ? [] : books}
        numColumns={columns}
        keyExtractor={(item) => String(item.id)}
        renderItem={({ item }) => (
          <BookTile
            book={item}
            width={coverWidth}
            onPress={() => navigation.navigate('Book', { bookId: item.id })}
          />
        )}
        ListHeaderComponent={listHeader}
        ListEmptyComponent={empty}
        ListFooterComponent={footer ?? undefined}
        columnWrapperStyle={{ gap: gutter }}
        contentContainerStyle={{
          paddingHorizontal: gutter,
          paddingBottom: insets.bottom + space['4xl'],
          gap: space['2xl'],
        }}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={handleRefresh}
            tintColor={colors.accent}
            colors={[colors.accent]}
            progressBackgroundColor={colors.paper}
          />
        }
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.5}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      />
    </View>
  )
}
