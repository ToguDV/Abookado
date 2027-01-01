import type {
  ReaderMargin,
  ReaderSettingsValue,
  ReaderTheme,
} from '../../../src/components/ReaderSettings'
import type { FoliateView } from './foliate'

export const defaultReaderSettings: ReaderSettingsValue = {
  size: 100,
  lineHeight: 1.55,
  theme: 'paper',
  margins: 'normal',
  pageSwipe: 'steady',
}

const marginPixels: Record<ReaderMargin, number> = {
  narrow: 24,
  normal: 48,
  wide: 72,
}

function readerColor(theme: ReaderTheme, part: 'bg' | 'ink' | 'accent'): string {
  const value = getComputedStyle(document.documentElement)
    .getPropertyValue(`--reader-${theme}-${part}`)
    .trim()

  if (value) return value
  return part === 'bg' ? 'Canvas' : part === 'ink' ? 'CanvasText' : 'currentColor'
}

/**
 * The publisher's sheet loads first, ours second with `!important`. That
 * overrides colours and rhythm without flattening the book's own typography.
 * PDF and fixed-layout EPUB are canvases: only zoom applies.
 */
export function applyReaderSettings(
  view: FoliateView,
  value: ReaderSettingsValue,
  fixedLayout: boolean,
): void {
  const renderer = view.renderer
  if (!renderer) return

  /* the swipe sensitivity is the paginator's in both layouts: PDF and
     fixed-layout EPUB turn pages with the same touch handlers, so the
     attribute must land before the fixed-layout return below (ADR-0062) */
  renderer.setAttribute('page-swipe', value.pageSwipe ?? 'steady')

  if (fixedLayout) {
    renderer.setAttribute('zoom', String(value.size / 100))
    return
  }

  renderer.setAttribute('margin', `${marginPixels[value.margins]}px`)
  renderer.setAttribute('gap', '7%')
  /* the paginator's settle slides (a swipe's lift, a toolbar/keyboard turn)
     only animate when this attribute is present; without it every turn
     teleported to the page boundary (ADR-0063). The engine drops the slide
     to an instant jump under `prefers-reduced-motion`. Fixed-layout
     rendering has no swipe or slide to switch on. */
  renderer.setAttribute('animated', '')

  const background = readerColor(value.theme, 'bg')
  const ink = readerColor(value.theme, 'ink')
  const accent = readerColor(value.theme, 'accent')

  /* An absent id repeated in `:not()` raises specificity by (1,0,0) each time
     without matching any element, so the theme outranks publisher classes,
     ids and `!important` declarations alike. */
  const guard = ':not(#__abookado_theme__):not(#__abookado_theme__):not(#__abookado_theme__)'

  const after = `
    html${guard} {
      font-size: ${value.size}% !important;
      background: ${background} !important;
      color: ${ink} !important;
      color-scheme: ${value.theme === 'night' ? 'dark' : 'light'};
    }
    body${guard} {
      background: ${background} !important;
      color: ${ink} !important;
      line-height: ${value.lineHeight} !important;
    }
    /* the publisher's fill and ink are not the reading surface: a Calibre
       conversion boxes headings in pale grey, which in night theme would sit
       under the theme's own pale ink. Flatten the paint, keep the details. */
    body *${guard}, body *${guard}::before, body *${guard}::after {
      background-color: transparent !important;
      color: inherit !important;
    }
    p, li, blockquote, dd, dt, figcaption {
      line-height: ${value.lineHeight} !important;
    }
    body a${guard}:link, body a${guard}:visited {
      color: ${accent} !important;
    }
    img, svg, video {
      max-width: 100% !important;
    }
    ::selection {
      background: ${accent} !important;
      color: ${background} !important;
    }
  `

  /* the before sheet is empty: there is no reset to apply ahead of the book */
  renderer.setStyles?.(['', after])
}

export function readerThemeColor(theme: ReaderTheme): string {
  return readerColor(theme, 'bg')
}
