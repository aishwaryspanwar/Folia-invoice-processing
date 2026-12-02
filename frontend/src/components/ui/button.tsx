import { cva, type VariantProps } from 'class-variance-authority'
import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

// eslint-disable-next-line react-refresh/only-export-components -- shared so links can look like buttons
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-all duration-200 disabled:pointer-events-none disabled:opacity-45 active:scale-x-[1.04] active:scale-y-[0.92] active:duration-75 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'btn-lime hover:brightness-[1.04]',
        secondary: 'bg-forest text-white hover:bg-moss',
        ghost: 'text-ink-300 hover:text-ink-100 hover:bg-ink-800',
        light: 'bg-white text-forest ring-1 ring-ink-700 hover:bg-ink-800',
        danger: 'bg-bad/10 text-bad ring-1 ring-bad/20 hover:bg-bad/15',
        success: 'bg-ok/10 text-ok ring-1 ring-ok/20 hover:bg-ok/15',
        warn: 'bg-note/10 text-note ring-1 ring-note/20 hover:bg-note/15',
      },
      size: {
        sm: 'h-11 px-4 text-[13px] sm:h-10',
        md: 'h-11 px-5',
        lg: 'h-14 px-8 text-[16px]',
        icon: 'h-11 w-11',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
)

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, ...props }, ref) => (
  <button ref={ref} className={cn(buttonVariants({ variant, size }), className)} {...props} />
))
Button.displayName = 'Button'
