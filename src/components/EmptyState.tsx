import { BookOpen, Plus } from 'lucide-react'
import { Button } from './Button'

export function EmptyState({ onUpload }: { onUpload?: () => void }) {
  return (
    <div className="flex flex-col items-center gap-4 text-center">
      <span className="grid h-14 w-14 place-items-center rounded-full border border-dashed border-morning/80 text-morning">
        <BookOpen size={20} strokeWidth={1.5} aria-hidden />
      </span>
      <h3 className="font-display text-[18px] tracking-[-0.01em] text-ink">Your shelf is empty</h3>
      <Button icon={<Plus size={14} aria-hidden />} onClick={onUpload}>
        Upload a book
      </Button>
    </div>
  )
}
