import { useId, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * A one-line tooltip that shows on hover and on keyboard focus (CSS in index.css, .tip). The host is focusable
 * on its own unless it wraps something focusable, and the tip text is wired up as its description for screen
 * readers, so nothing shown on hover is hidden from keyboard or assistive tech users.
 */
export function Tip({ text, children, className, focusable = true, as: Tag = 'span' }: {
  text: ReactNode
  children: ReactNode
  className?: string
  focusable?: boolean
  as?: 'span' | 'li'
}) {
  const id = useId()
  return (
    <Tag tabIndex={focusable ? 0 : undefined} aria-describedby={id} className={cn('tip-host relative inline-flex outline-offset-2', className)}>
      {children}
      <span role="tooltip" id={id} className="tip">{text}</span>
    </Tag>
  )
}

/** Clamps text to `lines` lines with a "More" toggle; the full text is always in the DOM. */
export function MoreText({ text, lines = 2, className }: { text: string; lines?: 1 | 2 | 3; className?: string }) {
  const [open, setOpen] = useState(false)
  const long = text.length > lines * 70
  const clamp = { 1: 'line-clamp-1', 2: 'line-clamp-2', 3: 'line-clamp-3' }[lines]
  return (
    <div className={className}>
      <p className={cn(!open && long && clamp)}>{text}</p>
      {long && (
        <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="tap-area mt-1 text-[12.5px] font-medium text-pine-deep hover:text-forest">
          {open ? 'Less' : 'More'}
        </button>
      )}
    </div>
  )
}
