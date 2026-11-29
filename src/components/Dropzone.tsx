import { Upload } from 'lucide-react'
import { useRef, useState } from 'react'
import type { BookFormat } from '../lib/books'
import { cn } from '../lib/cn'
import { FileBadge } from './FileBadge'

export type DroppedFile = {
  id: string
  name: string
  size: number
  format: BookFormat
  /** the browser File, ready to be sent to the server */
  file: File
}

function formatOf(name: string): BookFormat | null {
  const extension = name.toLowerCase().split('.').pop()
  return extension === 'epub' || extension === 'pdf' || extension === 'azw3' ? extension : null
}

const toDropped = (files: FileList | File[]): DroppedFile[] =>
  Array.from(files).flatMap((file) => {
    const format = formatOf(file.name)
    if (!format) return []
    return [
      {
        id: `${file.name}-${file.size}-${Math.random().toString(36).slice(2, 7)}`,
        name: file.name,
        size: file.size,
        format,
        file,
      },
    ]
  })

export function Dropzone({
  onFiles,
  className,
  forceDragging,
}: {
  onFiles?: (files: DroppedFile[]) => void
  className?: string
  forceDragging?: boolean
}) {
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const isDragging = forceDragging ?? dragging

  const accept = (files: FileList | File[] | null) => {
    if (!files) return
    const dropped = toDropped(files)
    if (dropped.length) onFiles?.(dropped)
  }

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label="Upload EPUB, PDF or AZW3 files"
      onClick={() => inputRef.current?.click()}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          inputRef.current?.click()
        }
      }}
      onDragOver={(event) => {
        event.preventDefault()
        setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault()
        setDragging(false)
        accept(event.dataTransfer.files)
      }}
      className={cn(
        'group flex h-[176px] w-full cursor-pointer flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed',
        'transition-colors duration-base ease-soft',
        isDragging
          ? 'border-accent bg-jet/45 dark:bg-jet/[0.12]'
          : 'border-opal/70 bg-paper/60 hover:border-morning hover:bg-paper',
        className,
      )}
    >
      <span
        className={cn(
          'grid h-12 w-12 place-items-center rounded-full transition-all duration-base ease-soft',
          isDragging
            ? 'scale-105 bg-accent text-on-accent'
            : 'bg-jet/50 text-accent dark:bg-jet/[0.16] group-hover:scale-105',
        )}
      >
        <Upload size={18} strokeWidth={1.8} aria-hidden />
      </span>
      <span className="flex items-center gap-1.5">
        <FileBadge format="epub" />
        <FileBadge format="pdf" />
        <FileBadge format="azw3" />
      </span>
      <input
        ref={inputRef}
        type="file"
        multiple
        accept=".epub,.pdf,.azw3,application/epub+zip,application/pdf"
        className="hidden"
        onChange={(event) => {
          accept(event.target.files)
          event.target.value = ''
        }}
      />
    </div>
  )
}
