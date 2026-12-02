import { cn } from '@/lib/utils'

/** A shimmering placeholder block. Size it with className; it is hidden from screen readers. */
export function Skeleton({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return <span aria-hidden className={cn('skeleton block', className)} style={style} />
}

/** Announces "Loading" once for a group of skeletons, so screen-reader users know something is coming. */
export function Loading({ label = 'Loading', className, children }: { label?: string; className?: string; children: React.ReactNode }) {
  return (
    <div role="status" aria-live="polite" className={className}>
      <span className="sr-only">{label}…</span>
      {children}
    </div>
  )
}
