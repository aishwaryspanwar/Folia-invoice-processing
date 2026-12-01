import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

export function Badge({ className, ...props }: HTMLAttributes<HTMLSpanElement>) {
  return (
    <span
      className={cn('inline-flex items-center gap-1.5 rounded-full bg-white/[0.07] px-3 py-1 text-[11.5px] font-medium text-ink-200', className)}
      {...props}
    />
  )
}
