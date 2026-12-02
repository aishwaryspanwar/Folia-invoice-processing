import { cva, type VariantProps } from 'class-variance-authority'
import { forwardRef, type ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'

// eslint-disable-next-line react-refresh/only-export-components -- shared so links can look like buttons
export const buttonVariants = cva(
  'inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full text-sm font-medium transition-all duration-200 disabled:pointer-events-none disabled:opacity-45 active:scale-x-[1.04] active:scale-y-[0.92] active:duration-75 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'btn-glow text-white hover:brightness-110',
        secondary: 'bg-white/[0.07] text-ink-100 hover:bg-white/[0.12]',
        ghost: 'text-ink-300 hover:text-ink-100 hover:bg-white/[0.06]',
        light: 'bg-white text-black hover:bg-ink-200',
        danger: 'bg-bad/15 text-bad hover:bg-bad/25',
        success: 'bg-ok/15 text-ok hover:bg-ok/25',
        warn: 'bg-note/12 text-note hover:bg-note/20',
      },
      size: {
        sm: 'h-9 px-4 text-[13px]',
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
