export type Tone = 'moss' | 'sage' | 'mist' | 'sand' | 'stone' | 'opal'
export type Motif = 'sun' | 'ridge' | 'arch' | 'lines' | 'window' | 'crescent' | 'dot' | 'wave'
export type BookFormat = 'epub' | 'pdf' | 'azw3'

export type LibraryBook = {
  id: string
  title: string
  author: string
  year: string
  format: BookFormat
  status: 'reading' | 'next' | 'finished'
  progress: number
  tone: Tone
  motif: Motif
  pages: number
}

import palette from './palette.json'

/** Only palette colors are used for covers. */
export const tones: Record<Tone, { bg: string; ink: string; edge: string; soft: string }> = {
  moss: { bg: '#627153', ink: '#F5F2E3', edge: 'rgba(255,255,255,.16)', soft: 'rgba(242,239,223,.24)' },
  sage: { bg: palette.morning, ink: '#2F3B2C', edge: 'rgba(255,255,255,.3)', soft: 'rgba(47,59,44,.2)' },
  mist: { bg: palette.jet, ink: '#33402F', edge: 'rgba(255,255,255,.5)', soft: 'rgba(51,64,47,.18)' },
  sand: { bg: palette.vanilla, ink: '#3E4434', edge: 'rgba(255,255,255,.45)', soft: 'rgba(62,68,52,.16)' },
  stone: { bg: '#E2DCCB', ink: '#535D4A', edge: 'rgba(255,255,255,.6)', soft: 'rgba(92,102,83,.16)' },
  opal: { bg: palette.opal, ink: '#2C352F', edge: 'rgba(255,255,255,.4)', soft: 'rgba(44,53,47,.16)' },
}

export const books: LibraryBook[] = [
  {
    id: 'noon',
    title: 'Noon in Ashes',
    author: 'Leon Vasari',
    year: '1971',
    format: 'epub',
    status: 'reading',
    progress: 0.62,
    tone: 'moss',
    motif: 'sun',
    pages: 240,
  },
  {
    id: 'valley',
    title: 'The Silent Valley',
    author: 'M. Otero',
    year: '1968',
    format: 'pdf',
    status: 'reading',
    progress: 0.35,
    tone: 'stone',
    motif: 'ridge',
    pages: 312,
  },
  {
    id: 'blue',
    title: 'The Blue Hour',
    author: 'Ana Ferro',
    year: '1974',
    format: 'epub',
    status: 'reading',
    progress: 0.18,
    tone: 'opal',
    motif: 'crescent',
    pages: 184,
  },
  {
    id: 'door',
    title: 'Red Door',
    author: 'Ines Vidal',
    year: '1962',
    format: 'epub',
    status: 'next',
    progress: 0,
    tone: 'moss',
    motif: 'arch',
    pages: 268,
  },
  {
    id: 'salt',
    title: 'River of Salt',
    author: 'T. Nakamura',
    year: '1979',
    format: 'pdf',
    status: 'next',
    progress: 0,
    tone: 'sand',
    motif: 'wave',
    pages: 356,
  },
  {
    id: 'summer',
    title: 'The Last Summer',
    author: 'J. Arriaga',
    year: '1970',
    format: 'epub',
    status: 'next',
    progress: 0,
    tone: 'mist',
    motif: 'lines',
    pages: 208,
  },
  {
    id: 'road',
    title: 'The Green Road',
    author: 'Clara Weiss',
    year: '1973',
    format: 'epub',
    status: 'next',
    progress: 0,
    tone: 'sage',
    motif: 'dot',
    pages: 296,
  },
  {
    id: 'observer',
    title: 'The Observer',
    author: 'R. Mbeki',
    year: '1966',
    format: 'pdf',
    status: 'next',
    progress: 0,
    tone: 'sand',
    motif: 'window',
    pages: 332,
  },
  {
    id: 'birds',
    title: 'The Fallen Birds',
    author: 'L. Holm',
    year: '1965',
    format: 'epub',
    status: 'next',
    progress: 0,
    tone: 'stone',
    motif: 'lines',
    pages: 176,
  },
  {
    id: 'tide',
    title: 'The Long Tide',
    author: 'Sofia Lund',
    year: '1977',
    format: 'pdf',
    status: 'finished',
    progress: 1,
    tone: 'opal',
    motif: 'wave',
    pages: 288,
  },
  {
    id: 'war',
    title: 'A Quiet War',
    author: 'N. Haddad',
    year: '1969',
    format: 'epub',
    status: 'finished',
    progress: 1,
    tone: 'stone',
    motif: 'dot',
    pages: 410,
  },
  {
    id: 'light',
    title: 'Light in the Storm',
    author: 'V. Petrov',
    year: '1971',
    format: 'pdf',
    status: 'finished',
    progress: 1,
    tone: 'mist',
    motif: 'sun',
    pages: 224,
  },
]

export const byStatus = (status: LibraryBook['status']) => books.filter((b) => b.status === status)

export const formatBytes = (bytes: number) =>
  bytes > 1_048_576 ? `${(bytes / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`
