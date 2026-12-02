import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

/**
 * The Folia "F" mark: a top bar with a sweeping underside, and an arm that flows down into the stem, parted by
 * a curved gap. Drawn in currentColor so it takes the colour of whatever it sits on.
 */
export function FoliaMark({ className }: { className?: string }) {
  return (
    <svg viewBox="110 99 173 186" aria-hidden className={className} fill="currentColor">
      <path d="M110 198 L110 135 A36 36 0 0 1 146 99 L275 99 Q282 99 282 106 L282 130 A22 22 0 0 1 260 152 L192 152 C152 152 120 168 110 198 Z" />
      <path d="M110 250 C119 204 153 168 206 168 L276 168 Q282 168 282 174 L282 197 A25 25 0 0 1 257 222 L196 222 A26 26 0 0 0 170 248 L170 285 L125 285 A15 15 0 0 1 110 270 Z" />
    </svg>
  )
}

/**
 * The mark in its rounded tile. `tone="light"` (lime tile, forest mark) for dark surfaces such as the hero and
 * footer; `tone="dark"` (forest tile, lime mark) for the light pages.
 */
export function FoliaLogoTile({ tone, className, ...rest }: { tone: 'light' | 'dark' } & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span {...rest} className={cn('grid size-9 shrink-0 place-items-center rounded-[11px]', tone === 'light' ? 'bg-lime text-forest' : 'bg-forest text-lime', className)}>
      <FoliaMark className="h-[19px] w-auto" />
    </span>
  )
}
