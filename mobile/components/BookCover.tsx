import { useMemo, type JSX } from 'react'
import {
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native'
import { Image } from 'expo-image'
import type { BookSummary } from '../../shared/books.ts'
import { fonts } from '../theme/fonts'
import { borderWidth, brand, objects, tracking, useTheme } from '../theme'
import { useApi } from '../lib/session'

/** A jacket is two units wide for every three tall: aspectRatio = width / height. */
const COVER_RATIO = 2 / 3

/**
 * 120 ms is the one motion the brief allows the jacket: a short fade when the
 * file's own image replaces the generated art. It is shorter than
 * `duration.fast` on purpose — a page-turn is not a cover arriving.
 */
const COVER_FADE_MS = 120

/**
 * Below this width the sheet's cover lettering steps aside and keeps only the
 * motif, edge and rail (`src/index.css`). The phone never draws one this small,
 * but the rule travels with the component.
 */
const LETTERING_FLOOR = 72

/**
 * The five brand colours, in the palette's order. A generated jacket picks its
 * spine by book id, so one title keeps its stripe across sessions and screens
 * without storing a colour anywhere.
 */
const SPINE_COLOURS = [
  brand.axolotl,
  brand.morning,
  brand.jet,
  brand.vanilla,
  brand.opal,
] as const

export type BookCoverBook = Pick<
  BookSummary,
  'id' | 'title' | 'authors' | 'format' | 'hasCover' | 'coverVersion'
>

export type BookCoverProps = {
  book: BookCoverBook
  /** The width the caller draws; the height follows the 2:3 ratio. */
  width: number
  onPress?: () => void
  style?: StyleProp<ViewStyle>
}

/**
 * The jacket the owner sees: the file's own cover when it has one, and the
 * generated jacket underneath it either way.
 *
 * The generated jacket is not a placeholder that disappears — it is the object
 * itself, painted from the palette in colours that keep their value in both
 * themes (a jacket is an object, not a surface). The authenticated image is
 * asked for at 320 px, one rung of the server's ladder (ADR-0053), and loads
 * over it. If it 401s, 404s or never arrives, the generated jacket is already
 * there: no empty box, no layout shift.
 */
export function BookCover({ book, width, onPress, style }: BookCoverProps): JSX.Element {
  const { colors, type, radius, space } = useTheme()
  const api = useApi()

  const spine = SPINE_COLOURS[Math.abs(book.id) % SPINE_COLOURS.length]
  const showLettering = width >= LETTERING_FLOOR
  const padding = width >= 120 ? space.md : space.sm

  const titleStep =
    width >= 240
      ? type.headline
      : width >= 160
        ? type.subtitle
        : width >= 110
          ? type.title
          : type['title-sm']
  const metaStep = width >= 160 ? type.meta : type.eyebrow

  const label =
    book.authors.length > 0
      ? `${book.title} by ${book.authors.join(', ')}`
      : book.title

  /* One source object for the life of the jacket: a fresh object on every
     render makes an image view re-check a cover it already has. */
  const coverSource = useMemo(
    () =>
      book.hasCover
        ? {
            uri: api.coverUrl(book.id, book.coverVersion, 320),
            headers: api.coverHeaders(),
          }
        : null,
    [api, book.hasCover, book.id, book.coverVersion],
  )

  const art = (
    <>
      <View
        accessible={false}
        importantForAccessibility="no-hide-descendants"
        style={StyleSheet.absoluteFill}
      >
        {showLettering ? (
          <View
            style={{
              flex: 1,
              justifyContent: 'space-between',
              paddingTop: padding,
              paddingRight: padding,
              paddingBottom: padding,
              paddingLeft: padding + space.xs,
            }}
          >
            <Text
              numberOfLines={2}
              style={{
                color: objects['tint-ink'],
                fontFamily: fonts.display,
                fontSize: metaStep.fontSize,
                lineHeight: metaStep.lineHeight,
                letterSpacing: tracking.caps * metaStep.fontSize,
                textTransform: 'uppercase',
                opacity: 0.7,
              }}
            >
              {book.authors.length > 0 ? book.authors.join(', ') : 'Unknown author'}
            </Text>

            <View style={{ gap: space.xs }}>
              <Text
                numberOfLines={3}
                style={{
                  color: objects['tint-ink'],
                  fontFamily: fonts.display,
                  fontSize: titleStep.fontSize,
                  lineHeight: titleStep.lineHeight,
                  letterSpacing: tracking.snug * titleStep.fontSize,
                }}
              >
                {book.title}
              </Text>
              <View
                style={{
                  height: borderWidth.thin,
                  backgroundColor: objects['tint-ink'],
                  opacity: 0.2,
                }}
              />
              <Text
                numberOfLines={1}
                style={{
                  color: objects['tint-ink'],
                  fontFamily: fonts.body,
                  fontSize: metaStep.fontSize,
                  lineHeight: metaStep.lineHeight,
                  letterSpacing: tracking.wider * metaStep.fontSize,
                  textTransform: 'uppercase',
                  opacity: 0.6,
                }}
              >
                {book.format}
              </Text>
            </View>
          </View>
        ) : null}

        <View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: 0,
            width: space.xs,
            backgroundColor: spine,
          }}
        />
      </View>

      {coverSource === null ? null : (
        <Image
          source={coverSource}
          contentFit="cover"
          transition={COVER_FADE_MS}
          cachePolicy="memory-disk"
          accessible={false}
          style={StyleSheet.absoluteFill}
        />
      )}
    </>
  )

  const frame: StyleProp<ViewStyle> = [
    {
      width,
      aspectRatio: COVER_RATIO,
      overflow: 'hidden',
      borderRadius: radius.sm,
      borderWidth: borderWidth.thin,
      borderColor: colors.line,
      backgroundColor: objects['cover-paper'],
    },
    style,
  ]

  if (onPress === undefined) {
    return (
      <View accessible accessibilityLabel={label} style={frame}>
        {art}
      </View>
    )
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [frame, pressed && { opacity: 0.85 }]}
    >
      {art}
    </Pressable>
  )
}
