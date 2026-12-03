import { ArrowRight } from 'lucide-react'
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * Arrow Fill Button: on hover or keyboard focus a Pine fill sweeps in from the left, the label turns white, the
 * icon slot fills and an ArrowRight slides in from the left as the original icon slides out. Press scales to
 * 0.98. Used for exactly two buttons: "Run all scenarios" and "Approve". forwardRef so dialog triggers can wrap it.
 */
export const ArrowFillButton = forwardRef<HTMLButtonElement, ButtonHTMLAttributes<HTMLButtonElement> & { icon: ReactNode }>(
  ({ icon, children, className, ...props }, ref) => (
    <button
      ref={ref}
      className={cn(
        'group/af relative isolate inline-flex h-11 items-center gap-2 overflow-hidden rounded-full pl-1.5 pr-4 text-[13px] font-medium transition-[color,transform] duration-300 ease-out-cubic active:scale-[0.98] disabled:pointer-events-none disabled:opacity-45 sm:h-10',
        className,
      )}
      {...props}
    >
      <span aria-hidden className="absolute inset-0 -z-10 origin-left scale-x-0 rounded-full bg-pine transition-transform duration-300 ease-out-cubic group-hover/af:scale-x-100 group-focus-visible/af:scale-x-100" />
      <span aria-hidden className="relative grid size-8 place-items-center overflow-hidden rounded-full bg-current/10 transition-colors duration-300 ease-out-cubic group-hover/af:bg-white group-focus-visible/af:bg-white [&_svg]:size-4">
        <span className="grid place-items-center transition-transform duration-300 ease-out-cubic group-hover/af:translate-x-[180%] group-focus-visible/af:translate-x-[180%]">{icon}</span>
        <ArrowRight className="absolute -translate-x-[180%] text-pine transition-transform duration-300 ease-out-cubic group-hover/af:translate-x-0 group-focus-visible/af:translate-x-0" />
      </span>
      <span className="transition-colors duration-300 ease-out-cubic group-hover/af:text-white group-focus-visible/af:text-white">{children}</span>
    </button>
  ),
)
ArrowFillButton.displayName = 'ArrowFillButton'
