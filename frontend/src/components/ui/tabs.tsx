import * as T from '@radix-ui/react-tabs'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const Tabs = T.Root
export const TabsContent = T.Content

export function TabsList({ className, ...props }: ComponentProps<typeof T.List>) {
  return <T.List className={cn('inline-flex gap-1.5 rounded-full', className)} {...props} />
}

export function TabsTrigger({ className, ...props }: ComponentProps<typeof T.Trigger>) {
  return (
    <T.Trigger
      className={cn(
        'inline-flex min-h-11 items-center rounded-full bg-white px-4 py-2 text-[13px] sm:min-h-10 font-medium text-ink-300 ring-1 ring-ink-700 transition-all hover:text-ink-100 data-[state=active]:chip-active data-[state=active]:ring-forest',
        className,
      )}
      {...props}
    />
  )
}

/** Segmented pill choice. Active = forest. */
export function PillGroup<T extends string>({ value, options, onChange, className }: {
  value: T
  options: { value: T; label: React.ReactNode }[]
  onChange: (v: T) => void
  className?: string
}) {
  return (
    <div className={cn('flex flex-wrap gap-1.5', className)} role="radiogroup">
      {options.map((o) => (
        <button
          key={o.value || 'all'}
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            'inline-flex h-11 items-center rounded-full px-3.5 text-[12.5px] font-medium transition-[color,background-color,box-shadow] duration-200 ease-out-cubic sm:h-10',
            value === o.value ? 'chip-active ring-1 ring-forest' : 'bg-white text-ink-300 ring-1 ring-ink-700 hover:text-ink-100',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
