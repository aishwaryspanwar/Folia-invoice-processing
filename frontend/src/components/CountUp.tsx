import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { useRef } from 'react'
import { DUR, EASE } from '@/lib/motion'
import { prefersReducedMotion } from '@/lib/utils'

gsap.registerPlugin(useGSAP)

/**
 * GSAP number counter.
 * Interruptible: the tweened object persists across renders, so a new value retargets from
 * whatever number is on screen right now instead of jumping back to the previous target.
 */
export function CountUp({ value, format = (n) => Math.round(n).toLocaleString('en-IN'), duration = DUR.long }: {
  value: number
  format?: (n: number) => string
  duration?: number
}) {
  const ref = useRef<HTMLSpanElement>(null)
  const state = useRef({ n: 0 })
  const first = useRef(true)

  useGSAP(() => {
    const el = ref.current
    if (!el) return
    if (prefersReducedMotion()) {
      state.current.n = value
      el.textContent = format(value)
      return
    }
    // the first real number counts up; later refreshes settle quickly so the figure is readable at once
    const d = first.current ? duration : DUR.short
    if (value !== 0) first.current = false
    gsap.to(state.current, {
      n: value,
      duration: d,
      ease: EASE.out, // slow in, slow out: big jumps decelerate into the final figure
      overwrite: true,
      onUpdate: () => {
        el.textContent = format(state.current.n)
      },
    })
  }, { dependencies: [value], scope: ref })

  return <span ref={ref} className="tnum">{format(0)}</span>
}
