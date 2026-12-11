import { BookOpen, Moon, RotateCcw, Sun, Type } from 'lucide-react'
import type { ReactNode } from 'react'
import { cn } from '../lib/cn'
import { Popover } from './Popover'
import { SegmentedTabs } from './SegmentedTabs'
import { Slider } from './Slider'

export type ReaderTheme = 'paper' | 'sepia' | 'night'
export type ReaderMargin = 'narrow' | 'normal' | 'wide'
/** `steady` needs a deliberate travel before a swipe turns the page; `sensitive` is the engine's upstream immediacy */
export type ReaderPageSwipe = 'steady' | 'sensitive'

export type ReaderSettingsValue = {
  size: number
  lineHeight: number
  theme: ReaderTheme
  margins: ReaderMargin
  pageSwipe: ReaderPageSwipe
}

export const readerPresets = {
  compact: { size: 90, lineHeight: 1.35 },
  normal: { size: 100, lineHeight: 1.55 },
  relaxed: { size: 112, lineHeight: 1.8 },
} as const

export type ReaderPreset = keyof typeof readerPresets

const themeTabs: { value: ReaderTheme; label: string; icon: ReactNode }[] = [
  { value: 'paper', label: 'Paper', icon: <Sun size={12} aria-hidden /> },
  { value: 'sepia', label: 'Sepia', icon: <BookOpen size={12} aria-hidden /> },
  { value: 'night', label: 'Night', icon: <Moon size={12} aria-hidden /> },
]

const marginTabs: { value: ReaderMargin; label: string }[] = [
  { value: 'narrow', label: 'Narrow' },
  { value: 'normal', label: 'Normal' },
  { value: 'wide', label: 'Wide' },
]

const pageSwipeTabs: { value: ReaderPageSwipe; label: string }[] = [
  { value: 'steady', label: 'Steady' },
  { value: 'sensitive', label: 'Sensitive' },
]

const marginPadding: Record<ReaderMargin, string> = {
  narrow: 'px-2',
  normal: 'px-4',
  wide: 'px-6',
}

/* literal strings so Tailwind keeps the custom utilities */
const previewTheme: Record<ReaderTheme, string> = {
  paper: 'reader-preview-paper',
  sepia: 'reader-preview-sepia',
  night: 'reader-preview-night',
}

/**
 * Typography panel for the reader: size, line height, reading theme and
 * margins, plus three presets. Fully controlled, so the consumer owns
 * persistence (see `usePersistentState`).
 */
export function ReaderSettings({
  value,
  onChange,
  presets = ['compact', 'normal', 'relaxed'],
  variant = 'text',
  className,
}: {
  value: ReaderSettingsValue
  onChange: (value: ReaderSettingsValue) => void
  presets?: ReaderPreset[]
  /** `pdf` is a canvas: only page zoom applies, so the text controls step aside. */
  variant?: 'text' | 'pdf'
  className?: string
}) {
  const currentPreset = presets.find(
    (preset) =>
      readerPresets[preset].size === value.size && readerPresets[preset].lineHeight === value.lineHeight,
  )

  const update = (patch: Partial<ReaderSettingsValue>) => onChange({ ...value, ...patch })

  return (
    <Popover
      label="Reading settings"
      placement="bottom-end"
      className={className}
      panelClassName="space-y-4"
      trigger={
        <button
          type="button"
          aria-label="Reading settings"
          title="Reading settings"
          className="grid h-9 w-9 place-items-center rounded-full bg-paper text-ink-soft ring-1 ring-inset ring-line transition-colors duration-base ease-soft hover:text-accent hover:ring-opal"
        >
          <Type size={15} aria-hidden />
        </button>
      }
    >
      {(close) => (
        <>
          <header className="flex items-center justify-between gap-2">
            <p className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">Reading settings</p>
            <button
              type="button"
              onClick={() =>
                update(
                  variant === 'pdf'
                    ? { size: 100 }
                    : { size: 100, lineHeight: 1.55, theme: 'paper', margins: 'normal', pageSwipe: 'steady' },
                )
              }
              className="inline-flex h-6 items-center gap-1 rounded-full px-1.5 font-mono text-eyebrow uppercase tracking-widest text-ink-muted transition-colors duration-base hover:text-accent"
            >
              <RotateCcw size={11} aria-hidden />
              Reset
            </button>
          </header>

          <Slider
            label={variant === 'pdf' ? 'Zoom' : 'Text size'}
            min={variant === 'pdf' ? 50 : 80}
            max={variant === 'pdf' ? 200 : 140}
            step={5}
            value={value.size}
            onChange={(size) => update({ size })}
            formatValue={(size) => `${size}%`}
          />

          {variant === 'pdf' ? (
            <p className="rounded-lg bg-shell px-2.5 py-2 text-meta leading-body text-ink-soft">
              PDF pages are a canvas. Zoom applies; typography and theme do not.
            </p>
          ) : (
            <>
              <Slider
                label="Line height"
                min={1.2}
                max={2}
                step={0.05}
                value={value.lineHeight}
                onChange={(lineHeight) => update({ lineHeight })}
                formatValue={(lineHeight) => `${lineHeight.toFixed(2)}×`}
              />

              <div>
                <p className="mb-1.5 font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">Theme</p>
                <SegmentedTabs
                  tabs={themeTabs}
                  value={value.theme}
                  onChange={(theme) => update({ theme })}
                  className="w-full"
                />
              </div>

              <div>
                <p className="mb-1.5 font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">Margins</p>
                <SegmentedTabs
                  tabs={marginTabs}
                  value={value.margins}
                  onChange={(margins) => update({ margins })}
                  className="w-full"
                />
              </div>

              <div>
                <p className="mb-1.5 font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">Page swipe</p>
                <SegmentedTabs
                  tabs={pageSwipeTabs}
                  value={value.pageSwipe}
                  onChange={(pageSwipe) => update({ pageSwipe })}
                  className="w-full"
                />
              </div>

              <div>
                <p className="mb-1.5 font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">Presets</p>
                <div className="flex items-center gap-1.5">
                  {presets.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={currentPreset === preset}
                      onClick={() => update(readerPresets[preset])}
                      className={cn(
                        'h-7 rounded-full px-2.5 font-mono text-eyebrow uppercase tracking-widest transition-colors duration-base',
                        currentPreset === preset
                          ? 'bg-accent text-on-accent'
                          : 'bg-paper text-ink-soft ring-1 ring-inset ring-line hover:text-ink hover:ring-opal',
                      )}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>

              <div
                className={cn(
                  'rounded-lg py-2.5 ring-1 ring-inset ring-line',
                  previewTheme[value.theme],
                  marginPadding[value.margins],
                )}
              >
                <p
                  className="text-body text-current"
                  style={{ fontSize: `${value.size}%`, lineHeight: value.lineHeight }}
                >
                  The letter arrives twice, and nobody mentions it.
                </p>
              </div>
            </>
          )}

          <button
            type="button"
            onClick={close}
            className="h-8 w-full rounded-full bg-accent text-body font-medium text-on-accent transition-colors duration-base hover:bg-accent/90"
          >
            Done
          </button>
        </>
      )}
    </Popover>
  )
}
