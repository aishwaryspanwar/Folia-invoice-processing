import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { cn, prefersReducedMotion } from '@/lib/utils'

const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789₹'
const DURATION_MS = 350

/**
 * Scramble Link: on hover or keyboard focus the label runs through random characters (A to Z, 0 to 9, ₹) and
 * resolves left to right in about 350 ms; the arrow nudges 3px right. A scramble already running is never
 * restarted. Only for inline text links. The accessible name is always the real label, and an invisible copy
 * of it holds the width so nothing around the link moves. Reduced motion: no scramble.
 */
export function ScrambleLink({ to, label, arrow, className }: { to: string; label: string; arrow?: boolean; className?: string }) {
  const out = useRef<HTMLSpanElement>(null)
  const running = useRef(false)
  const raf = useRef(0)
  useEffect(() => () => cancelAnimationFrame(raf.current), [])

  const scramble = () => {
    const el = out.current
    if (!el || running.current || prefersReducedMotion()) return
    running.current = true
    const t0 = performance.now()
    const frame = (now: number) => {
      const p = Math.min(1, (now - t0) / DURATION_MS)
      const fixed = Math.floor(label.length * p)
      let s = label.slice(0, fixed)
      for (let i = fixed; i < label.length; i++) s += label[i] === ' ' ? ' ' : CHARS[(Math.random() * CHARS.length) | 0]
      el.textContent = s
      if (p < 1) raf.current = requestAnimationFrame(frame)
      else { el.textContent = label; running.current = false }
    }
    raf.current = requestAnimationFrame(frame)
  }

  return (
    <Link
      to={to}
      aria-label={label}
      data-cursor="grow"
      onMouseEnter={scramble}
      onFocus={scramble}
      className={cn('scramble-link group inline-flex items-center gap-1.5', className)}
    >
      <span aria-hidden className="inline-grid whitespace-nowrap">
        <span className="invisible col-start-1 row-start-1">{label}</span>
        <span ref={out} className="col-start-1 row-start-1 overflow-hidden">{label}</span>
      </span>
      {arrow && <span aria-hidden className="link-arrow">→</span>}
    </Link>
  )
}
