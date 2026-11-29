import { useEffect, useState } from 'react'
import {
  AnnotationsSpecimen,
  AvatarSpecimen,
  ButtonSpecimen,
  ChipsSpecimen,
  ContinueSpecimen,
  CoverSpecimen,
  DropzoneSpecimen,
  EmptySpecimen,
  FileBadgeSpecimen,
  IconButtonSpecimen,
  PageSpecimen,
  PreviewSpecimen,
  ProgressSpecimen,
  ReaderSettingsSpecimen,
  SearchSpecimen,
  ShelfSpecimen,
  SidebarSpecimen,
  SpineSpecimen,
  TableOfContentsSpecimen,
  TabsSpecimen,
  ThemeToggleSpecimen,
  ToastSpecimen,
  ToolbarSpecimen,
  UploadRowSpecimen,
  WordmarkSpecimen,
} from './catalog/Specimens'
import { Section, Specimen, SpecimenGrid } from './catalog/Specimen'
import palette from './lib/palette.json'
import {
  AccordionSpecimen,
  AlertSpecimen,
  BadgeSpecimen,
  CardSpecimen,
  CheckboxSpecimen,
  ConfirmDialogSpecimen,
  DialogSpecimen,
  DividerSpecimen,
  DrawerSpecimen,
  DropdownSpecimen,
  KbdSpecimen,
  LoginScreenSpecimen,
  PopoverSpecimen,
  RadioSpecimen,
  SelectSpecimen,
  SkeletonSpecimen,
  SliderSpecimen,
  SpinnerSpecimen,
  SwitchSpecimen,
  TextareaSpecimen,
  TextFieldSpecimen,
  ToastProviderSpecimen,
  TooltipSpecimen,
} from './catalog/GenericSpecimens'
import { PreviewModal } from './components/PreviewModal'
import { ThemeToggle } from './components/ThemeToggle'
import { ToastProvider } from './components/ToastProvider'
import { Wordmark } from './components/Wordmark'
import type { LibraryBook } from './lib/books'
import { cn } from './lib/cn'

const sections = [
  {
    id: 'frame',
    title: 'Frame',
    items: [
      ['wordmark', 'Wordmark'],
      ['avatar', 'AvatarButton'],
      ['tabs', 'SegmentedTabs'],
      ['search', 'SearchField'],
      ['chips', 'FilterChips'],
      ['theme-toggle', 'ThemeToggle'],
      ['sidebar', 'SidebarNav'],
    ],
  },
  {
    id: 'books',
    title: 'Books',
    items: [
      ['cover', 'BookCover'],
      ['progress', 'Progress'],
      ['continue', 'ContinueReadingCard'],
      ['shelf-row', 'Shelf'],
      ['spines', 'SpineShelf'],
    ],
  },
  {
    id: 'upload',
    title: 'Upload',
    items: [
      ['file-badge', 'FileBadge'],
      ['dropzone', 'Dropzone'],
      ['upload-row', 'UploadRow'],
    ],
  },
  {
    id: 'reading',
    title: 'Reading',
    items: [
      ['page', 'BookPage'],
      ['toolbar', 'ReaderToolbar'],
      ['toc', 'TableOfContents'],
      ['reader-settings', 'ReaderSettings'],
      ['annotations', 'AnnotationsPanel'],
      ['preview', 'PreviewModal'],
    ],
  },
  {
    id: 'feedback',
    title: 'Feedback',
    items: [
      ['button', 'Button'],
      ['icon-button', 'IconButton'],
      ['toast', 'Toast'],
      ['toasts', 'ToastProvider'],
      ['spinner', 'Spinner'],
      ['empty', 'EmptyState'],
    ],
  },
  {
    id: 'primitives',
    title: 'Primitives',
    items: [
      ['badge', 'Badge'],
      ['kbd', 'Kbd'],
      ['divider', 'Divider'],
      ['card', 'Card'],
      ['alert', 'Alert'],
      ['tooltip', 'Tooltip'],
      ['skeleton', 'Skeleton'],
      ['accordion', 'Accordion'],
    ],
  },
  {
    id: 'inputs',
    title: 'Inputs',
    items: [
      ['textfield', 'TextField'],
      ['textarea', 'Textarea'],
      ['select', 'Select'],
      ['slider', 'Slider'],
      ['switch', 'Switch'],
      ['checkbox', 'Checkbox'],
      ['radio', 'RadioGroup'],
    ],
  },
  {
    id: 'overlays',
    title: 'Overlays',
    items: [
      ['dropdown', 'DropdownMenu'],
      ['dialog', 'Dialog'],
      ['popover', 'Popover'],
      ['confirm', 'ConfirmDialog'],
      ['drawer', 'Drawer'],
    ],
  },
  {
    id: 'access',
    title: 'Access',
    items: [['login', 'LoginScreen']],
  },
] as const

const sectionIds = sections.map((section) => section.id)

const totalComponents = sections.reduce((total, section) => total + section.items.length, 0)

const countOf = (id: string) => sections.find((section) => section.id === id)?.items.length ?? 0

const swatches = [
  { name: 'Axolotl', hex: palette.axolotl },
  { name: 'Morning Blue', hex: palette.morning },
  { name: 'Jet Stream', hex: palette.jet },
  { name: 'Dark Vanilla', hex: palette.vanilla },
  { name: 'Opal', hex: palette.opal },
]

function useCurrentSection() {
  const [current, setCurrent] = useState<string>(sectionIds[0])

  useEffect(() => {
    const onScroll = () => {
      let active = sectionIds[0]
      for (const id of sectionIds) {
        const element = document.getElementById(id)
        if (element && element.getBoundingClientRect().top <= 240) active = id
      }
      setCurrent(active)
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  return current
}

function Hero() {
  return (
    <section className="pb-10 pt-10 md:pt-14">
      <div className="flex flex-col gap-10 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <p className="mb-3 font-mono text-eyebrow uppercase tracking-index text-ink-muted">Component library</p>
          <h1 className="font-display text-hero text-ink">
            Library
          </h1>
        </div>

        <div className="grid w-full max-w-panel grid-cols-5 gap-2 sm:gap-3">
          {swatches.map((color) => (
            <div key={color.name}>
              <div
                className="h-12 rounded-lg ring-1 ring-inset ring-ink/[0.06] sm:h-16"
                style={{ backgroundColor: color.hex }}
              />
              <p className="mt-2 min-h-[2.6em] font-mono text-eyebrow uppercase leading-heading tracking-wider text-ink-muted">
                {color.name}
              </p>
              <p className="font-mono text-eyebrow leading-heading text-ink-muted">{color.hex}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}

function Index({ current }: { current: string }) {
  return (
    <aside className="hidden lg:block">
      <nav
        aria-label="Components"
        className="no-scrollbar sticky top-[84px] max-h-[calc(100vh-108px)] overflow-y-auto pb-10"
      >
        <p className="mb-4 font-mono text-eyebrow uppercase tracking-index text-ink-muted">Index</p>
        <ul className="space-y-5">
          {sections.map((section, index) => (
            <li key={section.id}>
              <a
                href={`#${section.id}`}
                className={cn(
                  'flex items-baseline gap-2 py-1 transition-colors duration-base',
                  current === section.id ? 'text-accent' : 'text-ink hover:text-accent',
                )}
              >
                <span className="font-mono text-eyebrow tabular-nums text-ink-muted">
                  {String(index + 1).padStart(2, '0')}
                </span>
                <span className="font-display text-title-sm tracking-snug">{section.title}</span>
              </a>
              <ul className="mt-2 space-y-1 border-l border-line pl-3">
                {section.items.map(([id, name]) => (
                  <li key={id}>
                    <a
                      href={`#${id}`}
                      className="flex min-h-[24px] items-center py-0.5 font-mono text-caption text-ink-muted transition-colors duration-base hover:text-accent"
                    >
                      {name}
                    </a>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      </nav>
    </aside>
  )
}

export default function App() {
  return (
    <ToastProvider>
      <Sheet />
    </ToastProvider>
  )
}

function Sheet() {
  const [preview, setPreview] = useState<LibraryBook | null>(null)
  const current = useCurrentSection()

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-header border-b border-line/70 bg-canvas/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 w-full max-w-sheet items-center justify-between px-4 sm:px-6">
          <Wordmark size="small" />
          <div className="flex items-center gap-3">
            <span className="hidden font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted sm:block">
              {totalComponents} components
            </span>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-sheet px-4 sm:px-6">
        <Hero />

        <nav className="no-scrollbar -mx-4 mb-2 flex gap-1.5 overflow-x-auto px-4 pb-5 lg:hidden">
          {sections.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              className="shrink-0 rounded-full bg-paper px-3 py-1.5 font-mono text-eyebrow uppercase tracking-widest text-ink-soft ring-1 ring-inset ring-line"
            >
              {section.title}
            </a>
          ))}
        </nav>

        <div className="lg:grid lg:grid-cols-[184px_minmax(0,1fr)] lg:gap-10">
          <Index current={current} />

          <div className="min-w-0">
            <Section id="frame" index={1} title="Frame" count={countOf('frame')}>
              <Specimen id="sidebar" name="SidebarNav" wide className="mb-3">
                <SidebarSpecimen />
              </Specimen>
              <SpecimenGrid>
                <Specimen id="wordmark" name="Wordmark">
                  <WordmarkSpecimen />
                </Specimen>
                <Specimen id="avatar" name="AvatarButton">
                  <AvatarSpecimen />
                </Specimen>
                <Specimen id="tabs" name="SegmentedTabs">
                  <TabsSpecimen />
                </Specimen>
                <Specimen id="search" name="SearchField">
                  <SearchSpecimen />
                </Specimen>
                <Specimen id="chips" name="FilterChips">
                  <ChipsSpecimen />
                </Specimen>
                <Specimen id="theme-toggle" name="ThemeToggle">
                  <ThemeToggleSpecimen />
                </Specimen>
              </SpecimenGrid>
            </Section>

            <Section id="books" index={2} title="Books" count={countOf('books')}>
              <SpecimenGrid>
                <Specimen id="cover" name="BookCover">
                  <CoverSpecimen />
                </Specimen>
                <Specimen id="progress" name="Progress">
                  <ProgressSpecimen />
                </Specimen>
                <Specimen id="continue" name="ContinueReadingCard">
                  <ContinueSpecimen />
                </Specimen>
              </SpecimenGrid>
              <Specimen id="shelf-row" name="Shelf" wide className="mt-3" stageClassName="py-8 md:px-8">
                <ShelfSpecimen onOpen={setPreview} />
              </Specimen>
              <Specimen id="spines" name="SpineShelf" wide className="mt-3" stageClassName="px-0 py-4">
                <SpineSpecimen onOpen={setPreview} />
              </Specimen>
            </Section>

            <Section id="upload" index={3} title="Upload" count={countOf('upload')}>
              <SpecimenGrid>
                <Specimen id="file-badge" name="FileBadge">
                  <FileBadgeSpecimen />
                </Specimen>
                <Specimen id="upload-row" name="UploadRow">
                  <UploadRowSpecimen />
                </Specimen>
                <Specimen id="dropzone" name="Dropzone">
                  <DropzoneSpecimen />
                </Specimen>
              </SpecimenGrid>
            </Section>

            <Section id="reading" index={4} title="Reading" count={countOf('reading')}>
              <SpecimenGrid cols={2}>
                <Specimen id="page" name="BookPage">
                  <PageSpecimen />
                </Specimen>
                <Specimen id="toolbar" name="ReaderToolbar">
                  <ToolbarSpecimen />
                </Specimen>
              </SpecimenGrid>
              <SpecimenGrid className="mt-3">
                <Specimen id="toc" name="TableOfContents" stageClassName="items-start py-5">
                  <TableOfContentsSpecimen />
                </Specimen>
                <Specimen id="reader-settings" name="ReaderSettings">
                  <ReaderSettingsSpecimen />
                </Specimen>
                <Specimen id="annotations" name="AnnotationsPanel" stageClassName="items-start py-5">
                  <AnnotationsSpecimen />
                </Specimen>
              </SpecimenGrid>
              <Specimen id="preview" name="PreviewModal" wide className="mt-3">
                <PreviewSpecimen onOpen={setPreview} />
              </Specimen>
            </Section>

            <Section id="feedback" index={5} title="Feedback" count={countOf('feedback')}>
              <SpecimenGrid cols={2}>
                <Specimen id="button" name="Button">
                  <ButtonSpecimen />
                </Specimen>
                <Specimen id="icon-button" name="IconButton">
                  <IconButtonSpecimen />
                </Specimen>
                <Specimen id="toast" name="Toast">
                  <ToastSpecimen />
                </Specimen>
                <Specimen id="toasts" name="ToastProvider">
                  <ToastProviderSpecimen />
                </Specimen>
                <Specimen id="spinner" name="Spinner">
                  <SpinnerSpecimen />
                </Specimen>
                <Specimen id="empty" name="EmptyState">
                  <EmptySpecimen />
                </Specimen>
              </SpecimenGrid>
            </Section>

            <Section id="primitives" index={6} title="Primitives" count={countOf('primitives')}>
              <SpecimenGrid>
                <Specimen id="badge" name="Badge">
                  <BadgeSpecimen />
                </Specimen>
                <Specimen id="kbd" name="Kbd">
                  <KbdSpecimen />
                </Specimen>
                <Specimen id="divider" name="Divider">
                  <DividerSpecimen />
                </Specimen>
                <Specimen id="card" name="Card">
                  <CardSpecimen />
                </Specimen>
                <Specimen id="alert" name="Alert">
                  <AlertSpecimen />
                </Specimen>
                <Specimen id="tooltip" name="Tooltip" stageClassName="py-12">
                  <TooltipSpecimen />
                </Specimen>
              </SpecimenGrid>
              <Specimen id="skeleton" name="Skeleton" wide className="mt-3" stageClassName="md:px-10">
                <SkeletonSpecimen />
              </Specimen>
              <Specimen id="accordion" name="Accordion" className="mt-3" stageClassName="items-start py-5">
                <AccordionSpecimen />
              </Specimen>
            </Section>

            <Section id="inputs" index={7} title="Inputs" count={countOf('inputs')}>
              <SpecimenGrid>
                <Specimen id="textfield" name="TextField">
                  <TextFieldSpecimen />
                </Specimen>
                <Specimen id="textarea" name="Textarea">
                  <TextareaSpecimen />
                </Specimen>
                <Specimen id="select" name="Select">
                  <SelectSpecimen />
                </Specimen>
                <Specimen id="slider" name="Slider">
                  <SliderSpecimen />
                </Specimen>
                <Specimen id="switch" name="Switch">
                  <SwitchSpecimen />
                </Specimen>
                <Specimen id="checkbox" name="Checkbox">
                  <CheckboxSpecimen />
                </Specimen>
                <Specimen id="radio" name="RadioGroup">
                  <RadioSpecimen />
                </Specimen>
              </SpecimenGrid>
            </Section>

            <Section id="overlays" index={8} title="Overlays" count={countOf('overlays')}>
              <SpecimenGrid cols={2}>
                <Specimen
                  id="dropdown"
                  name="DropdownMenu"
                  stageClassName="min-h-[240px] items-start px-5 py-6"
                >
                  <DropdownSpecimen />
                </Specimen>
                <Specimen id="dialog" name="Dialog" stageClassName="min-h-[240px]">
                  <DialogSpecimen />
                </Specimen>
                <Specimen id="popover" name="Popover" stageClassName="min-h-[140px]">
                  <PopoverSpecimen />
                </Specimen>
                <Specimen id="confirm" name="ConfirmDialog" stageClassName="min-h-[140px]">
                  <ConfirmDialogSpecimen />
                </Specimen>
                <Specimen id="drawer" name="Drawer" stageClassName="min-h-[140px]">
                  <DrawerSpecimen />
                </Specimen>
              </SpecimenGrid>
            </Section>

            <Section id="access" index={9} title="Access" count={countOf('access')}>
              <Specimen
                id="login"
                name="LoginScreen"
                wide
                stageClassName="items-stretch px-4 py-5"
              >
                <LoginScreenSpecimen />
              </Specimen>
            </Section>
          </div>
        </div>
      </main>

      <footer className="mx-auto flex w-full max-w-sheet items-center justify-between gap-4 px-4 pb-12 pt-2 sm:px-6">
        <Wordmark size="small" />
        <span className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">
          {totalComponents} components · 5 colors
        </span>
      </footer>

      <PreviewModal book={preview} onClose={() => setPreview(null)} />
    </div>
  )
}
