/**
 * The sheet's registry: what the index lists, what the render tree shows and
 * what the smoke suite checks. It lives in its own module, with no React in it,
 * because the browser suite reads it too — a specimen added here and never
 * rendered is a test failure instead of a quiet omission (ADR-0035).
 *
 * The id is the anchor and the `[[id, Name]]` order is the reading order.
 */
export const sections = [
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

export const sectionIds = sections.map((section) => section.id)

export const totalComponents = sections.reduce((total, section) => total + section.items.length, 0)

/** How many specimens a section claims in its header. */
export const countOf = (id: string) => sections.find((section) => section.id === id)?.items.length ?? 0
