import { ChevronDown } from 'lucide-react'
import { useId, useState } from 'react'
import { cn } from '../lib/cn'
import { EmptyState } from './EmptyState'
import { IconButton } from './Button'

export type Chapter = {
  id: string
  title: string
  depth?: number
  /** Omitted when the format exposes no printed page number (EPUB TOC href). */
  page?: number
  progress?: number
}

type ChapterNode = Chapter & { children: ChapterNode[] }

function buildTree(chapters: Chapter[]): ChapterNode[] {
  const roots: ChapterNode[] = []
  const stack: ChapterNode[] = []

  for (const chapter of chapters) {
    const depth = Math.max(0, chapter.depth ?? 0)
    const node: ChapterNode = { ...chapter, children: [] }
    while (stack.length > depth) stack.pop()
    const parent = stack[stack.length - 1]
    if (parent) parent.children.push(node)
    else roots.push(node)
    stack.push(node)
  }

  return roots
}

function parentIds(nodes: ChapterNode[]): string[] {
  return nodes.flatMap((node) =>
    node.children.length > 0 ? [node.id, ...parentIds(node.children)] : [],
  )
}

/**
 * EPUB tree (nested) or PDF list (flat). Active chapter uses
 * `aria-current="location"`; already read chapters show a progress dot.
 */
export function TableOfContents({
  chapters,
  currentId,
  onSelect,
  collapsible = true,
  title = 'Contents',
  className,
}: {
  chapters: Chapter[]
  currentId?: string
  onSelect?: (id: string, page?: number) => void
  collapsible?: boolean
  title?: string
  className?: string
}) {
  const tree = buildTree(chapters)
  const baseId = useId()
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set(parentIds(tree)))

  const toggle = (id: string) => {
    setExpanded((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  if (chapters.length === 0) {
    return (
      <EmptyState
        compact
        showUpload={false}
        icon={null}
        title="No chapters"
        description="This file does not expose a table of contents."
        className={className}
      />
    )
  }

  const renderNode = (node: ChapterNode) => {
    const active = node.id === currentId
    const open = expanded.has(node.id)
    const hasChildren = node.children.length > 0
    const progress = Math.min(1, Math.max(0, node.progress ?? 0))
    const listId = `${baseId}-${node.id}`

    return (
      <li key={node.id}>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            aria-current={active ? 'location' : undefined}
            onClick={() => onSelect?.(node.id, node.page)}
            className={cn(
              'flex min-h-[32px] flex-1 items-center gap-2 rounded-lg px-2 text-left transition-colors duration-fast',
              active ? 'bg-jet/60 text-accent dark:bg-jet/[0.14]' : 'text-ink-soft hover:bg-wash hover:text-ink',
            )}
          >
            <span
              aria-hidden
              className={cn(
                'h-1.5 w-1.5 shrink-0 rounded-full',
                progress > 0 ? 'bg-accent' : 'bg-line',
              )}
            />
            <span className="min-w-0 flex-1 truncate text-body">{node.title}</span>
            {progress > 0 && (
              <span
                aria-hidden
                className="h-0.5 w-4 shrink-0 overflow-hidden rounded-full bg-line"
              >
                <span className="block h-full rounded-full bg-accent" style={{ width: `${progress * 100}%` }} />
              </span>
            )}
            {node.page !== undefined && (
              <span className="shrink-0 font-mono text-caption tabular-nums text-ink-muted">{node.page}</span>
            )}
          </button>

          {hasChildren && collapsible && (
            <IconButton
              label={open ? `Collapse ${node.title}` : `Expand ${node.title}`}
              size="sm"
              className="shrink-0"
              aria-expanded={open}
              aria-controls={listId}
              onClick={() => toggle(node.id)}
            >
              <ChevronDown
                size={14}
                aria-hidden
                className={cn('transition-transform duration-base ease-soft', open && 'rotate-180')}
              />
            </IconButton>
          )}
        </div>

        {hasChildren && (
          <ul id={listId} className="collapse-grid" data-open={collapsible ? open : true}>
            <li className="min-h-0 overflow-hidden">
              <ul className="mt-0.5 space-y-0.5 border-l border-line pl-2">
                {node.children.map(renderNode)}
              </ul>
            </li>
          </ul>
        )}
      </li>
    )
  }

  return (
    <nav aria-label={title} className={cn('w-full', className)}>
      <p className="mb-2 px-2 font-mono text-eyebrow uppercase tracking-eyebrow text-ink-muted">{title}</p>
      <ul className="space-y-0.5">{tree.map(renderNode)}</ul>
    </nav>
  )
}
