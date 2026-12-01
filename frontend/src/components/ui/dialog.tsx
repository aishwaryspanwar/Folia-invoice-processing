import * as D from '@radix-ui/react-dialog'
import { X } from 'lucide-react'
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { growFromOrigin } from '@/lib/motion'
import { cn } from '@/lib/utils'

export const Dialog = D.Root
export const DialogTrigger = D.Trigger
export const DialogClose = D.Close

/** Sheet-style dialog. Origin awareness: the panel grows out of the button that opened it. */
export function DialogContent({ children, className, title, description }: {
  children: ReactNode
  className?: string
  title: string
  description?: ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (panel.current) growFromOrigin(panel.current)
  }, [])
  return (
    <D.Portal>
      <D.Overlay className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm" />
      <D.Content className="fixed left-1/2 top-1/2 z-50 w-[min(520px,92vw)] -translate-x-1/2 -translate-y-1/2 focus:outline-none">
        <div ref={panel} className={cn('relative rounded-[32px] border border-white/[0.07] bg-ink-850 p-7 shadow-2xl', className)}>
          <div className="mx-auto -mt-3 mb-4 h-1 w-10 rounded-full bg-white/15" />
          <div className="mb-5 px-8">
            <D.Title className="text-center text-xl font-medium tracking-tight">{title}</D.Title>
            {description && <D.Description className="mt-2 text-center text-sm text-ink-400">{description}</D.Description>}
          </div>
          {children}
          <D.Close className="absolute right-5 top-5 grid size-7 place-items-center rounded-full bg-white/10 text-ink-300 hover:bg-white/20 hover:text-white" aria-label="Close">
            <X className="size-3.5" />
          </D.Close>
        </div>
      </D.Content>
    </D.Portal>
  )
}
