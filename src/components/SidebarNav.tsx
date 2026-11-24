import { Bookmark, House, LibraryBig, Upload } from 'lucide-react'
import { useState } from 'react'
import type { LibraryBook } from '../lib/books'
import { cn } from '../lib/cn'
import { AvatarButton } from './AvatarButton'
import { ContinueReadingCard } from './ContinueReadingCard'
import { Wordmark } from './Wordmark'

const items = [
  { id: 'home', label: 'Home', icon: House },
  { id: 'library', label: 'My Library', icon: LibraryBig },
  { id: 'uploads', label: 'Uploads', icon: Upload },
  { id: 'highlights', label: 'Highlights', icon: Bookmark },
]

export function SidebarNav({
  current = 'library',
  book,
  className,
  onNav,
}: {
  current?: string
  book: LibraryBook
  className?: string
  onNav?: (id: string) => void
}) {
  const [active, setActive] = useState(current)

  return (
    <nav
      className={cn(
        'flex h-full w-[214px] flex-col rounded-[26px] bg-shell/80 p-3 ring-1 ring-inset ring-line/70',
        className,
      )}
      aria-label="Library"
    >
      <div className="px-2 pb-5 pt-2">
        <Wordmark />
      </div>

      <ul className="flex flex-col gap-0.5">
        {items.map(({ id, label, icon: Icon }) => (
          <li key={id}>
            <button
              type="button"
              onClick={() => {
                setActive(id)
                onNav?.(id)
              }}
              aria-current={active === id ? 'page' : undefined}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-[13px] transition-colors duration-300 ease-soft',
                active === id
                  ? 'bg-jet/60 text-accent dark:bg-jet/[0.14]'
                  : 'text-ink-soft hover:bg-wash hover:text-ink',
              )}
            >
              <Icon size={15} strokeWidth={1.7} aria-hidden />
              {label}
            </button>
          </li>
        ))}
      </ul>

      <div className="mt-auto flex flex-col gap-1 pt-6">
        <ContinueReadingCard book={book} />
        <div className="flex items-center justify-between px-1 pt-1">
          <AvatarButton />
        </div>
      </div>
    </nav>
  )
}
