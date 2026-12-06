/** @type {import('tailwindcss').Config} */
import { readFileSync } from 'node:fs'

/* the brief's palette lives in one file, shared with the components */
const palette = JSON.parse(readFileSync(new URL('./src/lib/palette.json', import.meta.url), 'utf8'))

/*
 * Design tokens — single source of truth.
 *
 * Components must NOT use arbitrary values (`text-[9px]`, `tracking-[0.18em]`,
 * `duration-300`, `z-50`, stray hex). The whole scale lives here;
 * `src/index.css` only carries tokens that need container queries (`cqw`) or
 * clamp(), which cannot be expressed as a static class.
 *
 * Type scale (px / line-height / usage):
 *   display   22 / 1.15  section title of the sheet
 *   headline  20 / 1.15  wordmark
 *   subtitle  19 / 1.25  dialog title
 *   title     17 / 1.3   card title / expanded preview
 *   lead      16 / 1.5   inputs (avoids iOS zoom) and smaller titles
 *   title-sm  15 / 1.15  compact preview, active spine
 *   body      14 / 1.55  controls, buttons, paragraphs, list options
 *   meta      13 / 1.45  secondary text, hints, alert/dialog body
 *   caption   12.5/1.3   chips, kbd, page counter
 *   eyebrow   12 / 1.35  mono small-caps labels (smallest legible step)
 *
 * 12px is the floor: nothing in the interface renders smaller than that.
 */
const type = {
  eyebrow: ['12px', { lineHeight: '1.35' }],
  caption: ['12.5px', { lineHeight: '1.3' }],
  meta: ['13px', { lineHeight: '1.45' }],
  body: ['14px', { lineHeight: '1.55' }],
  'title-sm': ['15px', { lineHeight: '1.15' }],
  lead: ['16px', { lineHeight: '1.5' }],
  title: ['17px', { lineHeight: '1.3' }],
  subtitle: ['19px', { lineHeight: '1.25' }],
  headline: ['20px', { lineHeight: '1.15' }],
  display: ['22px', { lineHeight: '1.15' }],
}

/* tracking: negative for display type, positive for mono small caps */
const tracking = {
  tighter: '-0.035em',
  tight: '-0.02em',
  snug: '-0.01em',
  wide: '0.06em',
  wider: '0.1em',
  widest: '0.12em',
  caps: '0.16em',
  eyebrow: '0.18em',
  index: '0.24em',
}

const leading = {
  flat: '1',
  cover: '0.88',
  display: '1.05',
  heading: '1.3',
  body: '1.5',
}

export default {
  /* `desktop/` is the Tauri shell's own screen: same tokens, its own bundle
     (`vite.desktop.config.ts`), and it is in `check:tokens` like the rest */
  content: ['./index.html', './app/**/*.{ts,tsx,html}', './src/**/*.{ts,tsx}', './desktop/**/*.{ts,tsx,html}'],
  darkMode: 'class',
  theme: {
    /* replaces the default ramp: no stray text-xs / text-sm */
    fontSize: type,
    extend: {
      /* tracking: negative for display type, positive for mono small caps */
      letterSpacing: tracking,
      lineHeight: leading,
      colors: {
        /* the five colors from the brief — fixed in both themes */
        ...palette,
        /* "objects" (spines, covers): fixed color, never themed */
        'cover-paper': '#FAF8F1',
        'cover-edge': '#F4F0E3',
        'cover-accent': '#4F5D43',
        'tint-ink': '#26301F',
        'vanilla-ink': '#6E5B34',
        'vanilla-ink-dark': '#E7D9B4',
        /* semantic tokens, resolved per theme in src/index.css */
        canvas: 'rgb(var(--canvas) / <alpha-value>)',
        paper: 'rgb(var(--paper) / <alpha-value>)',
        shell: 'rgb(var(--shell) / <alpha-value>)',
        page: 'rgb(var(--page) / <alpha-value>)',
        ink: 'rgb(var(--ink) / <alpha-value>)',
        'ink-soft': 'rgb(var(--ink-soft) / <alpha-value>)',
        'ink-muted': 'rgb(var(--ink-muted) / <alpha-value>)',
        line: 'rgb(var(--line) / <alpha-value>)',
        accent: 'rgb(var(--accent) / <alpha-value>)',
        'on-accent': 'rgb(var(--on-accent) / <alpha-value>)',
        wash: 'rgb(var(--wash) / <alpha-value>)',
        danger: 'rgb(var(--danger) / <alpha-value>)',
        plank: 'rgb(var(--plank) / <alpha-value>)',
        'plank-top': 'rgb(var(--plank-top) / <alpha-value>)',
        scrim: 'rgb(var(--scrim) / <alpha-value>)',
      },
      fontFamily: {
        display: ['Fraunces', 'Iowan Old Style', 'Palatino', 'Georgia', 'serif'],
        sans: ['Inter', 'ui-sans-serif', 'system-ui', '-apple-system', 'sans-serif'],
        mono: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'Consolas', 'monospace'],
      },
      /* self-sized blocks (cover, page): type in cqw, floored at 12px */
      fontSize: {
        hero: ['clamp(2.8rem, 8vw, 4.4rem)', { lineHeight: '0.88', letterSpacing: '-0.035em' }],
        'cover-title': ['clamp(13px, 13.5cqw, 34px)', { lineHeight: '0.94', letterSpacing: '-0.015em' }],
        'cover-meta': ['clamp(12px, 4.4cqw, 15px)', { lineHeight: '1.25', letterSpacing: '0.12em' }],
        'page-title': ['clamp(13px, 6.4cqw, 26px)', { lineHeight: '1.05' }],
        'page-kicker': ['clamp(13px, 4.4cqw, 22px)', { lineHeight: '1' }],
      },
      aspectRatio: {
        paper: '1 / 1.414',
        cover: '2 / 3',
      },
      maxWidth: {
        sheet: '1240px',
        auth: '400px',
        panel: '560px',
        popover: '288px',
        drawer: '320px',
      },
      /* elevation and detail of the "objects" (spine, page, shelf) */
      boxShadow: {
        soft: '0 1px 2px rgba(20,26,20,0.06), 0 10px 30px -18px rgba(20,26,20,0.35)',
        lift: '0 18px 44px -26px rgba(20,26,20,0.5)',
        book: '0 4px 10px -4px rgba(20,26,20,0.35), 0 16px 22px -20px rgba(20,26,20,0.45)',
        tab: '0 1px 2px rgba(43,49,39,0.08)',
        knob: '0 1px 2px rgba(20,26,20,0.35)',
        key: '0 1px 0 rgb(var(--line))',
        page: '0 1px 2px rgba(43,49,39,0.06)',
        'page-dark': '0 2px 10px rgba(0,0,0,0.35)',
        gutter: 'inset 1px 0 0 rgba(43,49,39,0.12), inset -1px 0 0 rgba(255,255,255,0.7)',
        'spine-line': 'inset 1px 0 0 rgba(43,49,39,0.12)',
        'shelf-top': 'inset 0 1px 0 rgba(255,255,255,0.35)',
        shelf: '0 16px 20px -18px rgba(20,26,20,0.7)',
        plank: '0 18px 22px -20px rgba(20,26,20,0.8)',
      },
      transitionDuration: {
        fast: '200ms',
        base: '300ms',
        slow: '500ms',
      },
      transitionTimingFunction: {
        soft: 'cubic-bezier(0.22, 0.8, 0.24, 1)',
      },
      zIndex: {
        header: '30',
        popover: '40',
        overlay: '50',
      },
      keyframes: {
        rise: {
          '0%': { opacity: '0', transform: 'translateY(10px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        fade: {
          '0%': { opacity: '0' },
          '100%': { opacity: '1' },
        },
        spin: {
          '0%': { transform: 'rotate(0deg)' },
          '100%': { transform: 'rotate(360deg)' },
        },
        'slide-start': {
          '0%': { opacity: '0', transform: 'translateX(-100%)' },
          '100%': { opacity: '1', transform: 'translateX(0)' },
        },
        'slide-end': {
          '0%': { opacity: '0', transform: 'translateX(100%)' },
          '100%': { opacity: '1', transform: 'translateX(0)' },
        },
      },
      animation: {
        rise: 'rise 0.5s cubic-bezier(0.22,0.8,0.24,1) both',
        fade: 'fade 0.35s ease-out both',
        spin: 'spin 900ms linear infinite',
        'slide-start': 'slide-start 0.4s cubic-bezier(0.22,0.8,0.24,1) both',
        'slide-end': 'slide-end 0.4s cubic-bezier(0.22,0.8,0.24,1) both',
      },
    },
  },
  plugins: [],
}
