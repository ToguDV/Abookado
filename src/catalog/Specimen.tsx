import type { ReactNode } from 'react'
import { cn } from '../lib/cn'

export function Specimen({
  id,
  name,
  children,
  className,
  stageClassName,
  wide,
}: {
  id: string
  name: string
  children: ReactNode
  className?: string
  stageClassName?: string
  wide?: boolean
}) {
  return (
    <section id={id} className={cn('scroll-mt-28', className)}>
      <div className="flex h-full flex-col overflow-hidden rounded-[20px] bg-paper ring-1 ring-inset ring-line/80">
        <header className="flex items-center justify-between px-4 pb-2.5 pt-3.5">
          <h3 className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">{name}</h3>
          <span aria-hidden className="h-1 w-1 rounded-full bg-morning/80" />
        </header>
        <div
          className={cn(
            'm-1.5 mt-0 flex flex-1 items-center justify-center rounded-[15px] bg-canvas/40 p-5 ring-1 ring-inset ring-line/40',
            wide && 'p-6 md:p-9',
            stageClassName,
          )}
        >
          {children}
        </div>
      </div>
    </section>
  )
}

export function Section({
  id,
  index,
  title,
  count,
  children,
}: {
  id: string
  index: number
  title: string
  count: number
  children: ReactNode
}) {
  return (
    <section id={id} className="scroll-mt-28 pb-12">
      <header className="mb-5 flex items-baseline justify-between gap-4 border-t border-line pt-6">
        <div className="flex items-baseline gap-3">
          <span className="font-mono text-eyebrow tabular-nums text-ink-muted">{String(index).padStart(2, '0')}</span>
          <h2 className="font-display text-display tracking-tight text-ink">{title}</h2>
        </div>
        <span className="font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">{count}</span>
      </header>
      {children}
    </section>
  )
}

export function SpecimenGrid({
  children,
  className,
  cols = 3,
}: {
  children: ReactNode
  className?: string
  cols?: 2 | 3
}) {
  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-3 md:grid-cols-2',
        cols === 3 ? 'xl:grid-cols-3' : 'xl:grid-cols-2',
        className,
      )}
    >
      {children}
    </div>
  )
}
