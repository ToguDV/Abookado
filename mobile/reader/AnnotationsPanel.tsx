import { useMemo, useState, type JSX } from 'react'
import {
  Alert,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native'
import {
  ArrowRight,
  Bookmark,
  CloudOff,
  Highlighter,
  Pencil,
  RefreshCw,
  StickyNote,
  Trash2,
} from 'lucide-react-native'
import type { BookFormat } from '../../shared/books.ts'
import type { ReaderAnnotation } from '../../shared/reader.ts'
import type { Locator } from 'react-native-readium'
import { Badge } from '../components/Badge'
import { EmptyState } from '../components/EmptyState'
import { FilterChip } from '../components/FilterChip'
import { IconButton } from '../components/IconButton'
import { formatDate, formatCount } from '../components/format.ts'
import { borderWidth, tracking, useTheme } from '../theme'
import { fonts } from '../theme/fonts'
import {
  annotationPlaceLabel,
  hexForAnnotationColor,
  isLocatorAnnotation,
} from './readerLogic'

type KindFilter = 'all' | 'bookmark' | 'highlight' | 'note'

const KIND = {
  bookmark: { label: 'Bookmark', icon: Bookmark },
  highlight: { label: 'Highlight', icon: Highlighter },
  note: { label: 'Note', icon: StickyNote },
} as const

const FILTERS: { value: KindFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'bookmark', label: 'Bookmarks' },
  { value: 'highlight', label: 'Highlights' },
  { value: 'note', label: 'Notes' },
]

export type AnnotationsPanelProps = {
  annotations: ReaderAnnotation[]
  positions: Locator[]
  format: BookFormat
  pending: ReadonlySet<string>
  pendingCount: number
  emptyDescription: string
  onJump: (annotation: ReaderAnnotation) => void
  onEdit: (annotation: ReaderAnnotation) => void
  onDelete: (annotation: ReaderAnnotation) => void
  onSync: () => void
}

/**
 * The book's annotations, drawn as the sheet's cards rather than as a list of
 * sentences: a kind icon, the place, the colour, a pending badge, the excerpt
 * quoted in the display face and the note in its own bubble. Filters carry
 * their own counts, the way `AnnotationsPanel` does on the web.
 *
 * A CFI row (made on the desktop reader) is listed but not jumpable: this
 * engine cannot resolve another engine's position (ADR-0066), and a dead
 * "Go to" is worse than a card that says where it came from.
 */
export function AnnotationsPanel({
  annotations,
  positions,
  format,
  pending,
  pendingCount,
  emptyDescription,
  onJump,
  onEdit,
  onDelete,
  onSync,
}: AnnotationsPanelProps): JSX.Element {
  const { colors, type, radius, space } = useTheme()
  const [filter, setFilter] = useState<KindFilter>('all')

  const counts = useMemo(() => {
    const byKind = { all: annotations.length, bookmark: 0, highlight: 0, note: 0 }
    for (const annotation of annotations) byKind[annotation.kind] += 1
    return byKind
  }, [annotations])

  const visible =
    filter === 'all'
      ? annotations
      : annotations.filter((annotation) => annotation.kind === filter)

  const emptyTitle =
    filter === 'all'
      ? 'No annotations yet'
      : `No ${filter === 'note' ? 'notes' : `${filter}s`} yet`

  return (
    <View style={{ gap: space.md }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: space.sm,
        }}
      >
        <Text
          accessibilityRole="header"
          style={{
            color: colors.ink,
            fontFamily: fonts.display,
            fontSize: type.lead.fontSize,
            lineHeight: type.lead.lineHeight,
          }}
        >
          In this book
        </Text>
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
          {formatCount(annotations.length, 'annotation', 'annotations')}
        </Text>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ gap: space.sm, paddingVertical: space.xs }}
      >
        {FILTERS.map((item) => (
          <FilterChip
            key={item.value}
            label={`${item.label} ${counts[item.value]}`}
            selected={filter === item.value}
            onPress={() => setFilter(item.value)}
          />
        ))}
      </ScrollView>

      {pendingCount > 0 ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${pendingCount} changes not synced. Sync now`}
          onPress={onSync}
          style={({ pressed }) => [
            {
              minHeight: space['5xl'],
              flexDirection: 'row',
              alignItems: 'center',
              gap: space.sm,
              paddingHorizontal: space.md,
              borderRadius: radius.md,
              borderWidth: borderWidth.thin,
              borderColor: colors.line,
              backgroundColor: colors.wash,
            },
            pressed && { opacity: 0.75 },
          ]}
        >
          <CloudOff size={space.xl} color={colors['ink-soft']} aria-hidden />
          <Text
            style={{
              flex: 1,
              color: colors['ink-soft'],
              fontFamily: fonts.body,
              fontSize: type.meta.fontSize,
              lineHeight: type.meta.lineHeight,
            }}
          >
            {`${formatCount(pendingCount, 'change', 'changes')} waiting to sync`}
          </Text>
          <RefreshCw size={space.lg} color={colors.accent} aria-hidden />
        </Pressable>
      ) : null}

      {visible.length === 0 ? (
        <EmptyState compact title={emptyTitle} description={emptyDescription} />
      ) : (
        <View style={{ gap: space.sm }}>
          {visible.map((annotation) => {
            const kind = KIND[annotation.kind]
            const KindIcon = kind.icon
            const place = annotationPlaceLabel(annotation, positions, format)
            const jumpable = isLocatorAnnotation(annotation)
            const waiting = pending.has(annotation.id)

            return (
              <View
                key={annotation.id}
                style={{
                  overflow: 'hidden',
                  borderRadius: radius.lg,
                  borderWidth: borderWidth.thin,
                  borderColor: colors.line,
                  backgroundColor: colors.paper,
                  paddingLeft: space.lg,
                  paddingRight: space.md,
                  paddingVertical: space.md,
                }}
              >
                <View
                  accessible={false}
                  importantForAccessibility="no-hide-descendants"
                  style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    left: 0,
                    width: space.xs,
                    backgroundColor: hexForAnnotationColor(annotation.color),
                  }}
                />

                <View
                  style={{
                    flexDirection: 'row',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: space.xs,
                  }}
                >
                  <KindIcon size={space.md} color={colors['ink-muted']} aria-hidden />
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
                    {kind.label}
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
                  {waiting ? <Badge variant="accent">Not synced</Badge> : null}
                  <Text
                    style={{
                      marginLeft: 'auto',
                      color: colors['ink-muted'],
                      fontFamily: fonts.body,
                      fontSize: type.eyebrow.fontSize,
                      lineHeight: type.eyebrow.lineHeight,
                    }}
                  >
                    {formatDate(annotation.createdAt)}
                  </Text>
                </View>

                {annotation.excerpt ? (
                  <Text
                    numberOfLines={3}
                    style={{
                      marginTop: space.sm,
                      color: colors.ink,
                      fontFamily: fonts.display,
                      fontSize: type.meta.fontSize,
                      lineHeight: type.meta.lineHeight,
                    }}
                  >
                    {`“${annotation.excerpt.trim()}”`}
                  </Text>
                ) : null}

                {annotation.note ? (
                  <Text
                    style={{
                      marginTop: space.sm,
                      paddingHorizontal: space.sm,
                      paddingVertical: space.sm,
                      borderRadius: radius.md,
                      backgroundColor: colors.shell,
                      color: colors['ink-soft'],
                      fontFamily: fonts.body,
                      fontSize: type.meta.fontSize,
                      lineHeight: type.meta.lineHeight,
                    }}
                  >
                    {annotation.note}
                  </Text>
                ) : null}

                <View
                  style={{
                    marginTop: space.sm,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: space.sm,
                  }}
                >
                  {jumpable ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Go to ${kind.label.toLowerCase()}`}
                      onPress={() => onJump(annotation)}
                      style={({ pressed }) => [
                        {
                          minHeight: space['5xl'],
                          flexDirection: 'row',
                          alignItems: 'center',
                          gap: space.xs,
                          paddingHorizontal: space.sm,
                          borderRadius: radius.full,
                        },
                        pressed && { opacity: 0.7 },
                      ]}
                    >
                      <Text
                        style={{
                          color: colors['ink-soft'],
                          fontFamily: fonts.body,
                          fontSize: type.meta.fontSize,
                          lineHeight: type.meta.lineHeight,
                        }}
                      >
                        Go to page
                      </Text>
                      <ArrowRight size={space.md} color={colors['ink-soft']} aria-hidden />
                    </Pressable>
                  ) : (
                    <Text
                      style={{
                        flexShrink: 1,
                        color: colors['ink-muted'],
                        fontFamily: fonts.body,
                        fontSize: type.eyebrow.fontSize,
                        lineHeight: type.eyebrow.lineHeight,
                      }}
                    >
                      Created on the desktop reader
                    </Text>
                  )}

                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    {annotation.kind !== 'bookmark' ? (
                      <IconButton
                        label="Edit note"
                        icon={({ color, size }) => (
                          <Pencil size={size} color={color} aria-hidden />
                        )}
                        onPress={() => onEdit(annotation)}
                                  />
                    ) : null}
                    <IconButton
                      label="Delete annotation"
                      tone="danger"
                      icon={({ color, size }) => (
                        <Trash2 size={size} color={color} aria-hidden />
                      )}
                      onPress={() => {
                        Alert.alert(
                          'Delete this annotation?',
                          'The highlight and its note will be removed from this book.',
                          [
                            { text: 'Cancel', style: 'cancel' },
                            {
                              text: 'Delete annotation',
                              style: 'destructive',
                              onPress: () => onDelete(annotation),
                            },
                          ],
                        )
                      }}
                              />
                  </View>
                </View>
              </View>
            )
          })}
        </View>
      )}
    </View>
  )
}
