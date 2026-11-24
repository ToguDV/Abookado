/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        /* the five colors from the brief — fixed in both themes */
        axolotl: '#6A7A5A',
        morning: '#8DAF9B',
        jet: '#BED2BA',
        vanilla: '#D7CBB2',
        opal: '#AAC4BC',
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
      boxShadow: {
        soft: '0 1px 2px rgba(20,26,20,0.06), 0 10px 30px -18px rgba(20,26,20,0.35)',
        lift: '0 18px 44px -26px rgba(20,26,20,0.5)',
        book: '0 4px 10px -4px rgba(20,26,20,0.35), 0 16px 22px -20px rgba(20,26,20,0.45)',
      },
      transitionTimingFunction: {
        soft: 'cubic-bezier(0.22, 0.8, 0.24, 1)',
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
      },
      animation: {
        rise: 'rise 0.5s cubic-bezier(0.22,0.8,0.24,1) both',
        fade: 'fade 0.35s ease-out both',
      },
    },
  },
  plugins: [],
}
