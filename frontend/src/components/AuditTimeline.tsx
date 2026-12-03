import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { ChevronRight } from 'lucide-react'
import { useLayoutEffect, useRef, useState } from 'react'
import { clock } from '@/lib/format'
import type { RunEvent } from '@/lib/types'
import { cn, prefersReducedMotion } from '@/lib/utils'

gsap.registerPlugin(ScrollTrigger)

const STATUS_STYLE: Record<string, string> = {
  run_started: 'text-info',
  stage_started: 'text-ink-400',
  stage_completed: 'text-ok',
  stage_failed: 'text-bad',
  stage_skipped: 'text-ink-500',
  run_completed: 'text-accent',
  review: 'text-note',
  superseded: 'text-ink-400',
}

// the final decision node: approved Pine, held amber, rejected red
const OUTCOME_NODE: Record<string, string> = {
  APPROVED: 'bg-pine ring-pine/30',
  APPROVED_WITH_NOTE: 'bg-pine ring-pine/30',
  NEEDS_REVIEW: 'bg-note ring-note/30',
  REJECTED: 'bg-bad ring-bad/30',
}

/**
 * Timeline: the audit trail as a vertical line that draws downward as you scroll (a scrubbed ScrollTrigger kept
 * in step with Lenis). Each event's node pops in when the line reaches it and its text fades in; the final
 * decision node is larger and coloured by outcome. Click an event to see its payload. Reduced motion: all drawn.
 */
export function AuditTimeline({ events }: { events: RunEvent[] }) {
  const [open, setOpen] = useState<number | null>(null)
  const list = useRef<HTMLOListElement>(null)
  const line = useRef<HTMLSpanElement>(null)

  useLayoutEffect(() => {
    const el = list.current
    const ln = line.current
    if (!el || !ln || !events.length) return
    const nodes = [...el.querySelectorAll<HTMLElement>('[data-node]')]
    const texts = [...el.querySelectorAll<HTMLElement>('[data-node-text]')]
    if (prefersReducedMotion()) {
      gsap.set(ln, { scaleY: 1 })
      return
    }
    const ctx = gsap.context(() => {
      gsap.set(ln, { scaleY: 0, transformOrigin: 'top' })
      gsap.set(nodes, { scale: 0 })
      gsap.set(texts, { opacity: 0 })
      const shown = new Set<number>()
      const reach = (progress: number) => {
        const top = el.getBoundingClientRect().top
        const h = el.offsetHeight || 1
        nodes.forEach((n, i) => {
          if (shown.has(i)) return
          const r = n.getBoundingClientRect()
          if ((r.top + r.height / 2 - top) / h <= progress + 0.005) {
            shown.add(i)
            gsap.to(n, { scale: 1, duration: 0.3, ease: 'back.out(2.5)' })
            gsap.to(texts[i], { opacity: 1, duration: 0.25, ease: 'power2.out' })
          }
        })
      }
      const tween = gsap.to(ln, {
        scaleY: 1,
        ease: 'none',
        scrollTrigger: {
          trigger: el,
          start: 'clamp(top 80%)',
          end: 'clamp(bottom 70%)',
          scrub: 0.3,
          onUpdate: (self) => reach(self.progress),
          onRefresh: (self) => reach(self.progress),
        },
      })
      reach(tween.scrollTrigger?.progress ?? 0)
    }, el)
    return () => ctx.revert()
  }, [events.length])

  return (
    <ol ref={list} className="relative pl-9">
      {/* the rail and the line that draws over it */}
      <span aria-hidden className="absolute bottom-3 left-[11px] top-3 w-px bg-ink-700" />
      <span ref={line} aria-hidden className="absolute bottom-3 left-[11px] top-3 w-px bg-pine" />
      {events.map((e, i) => {
        const hasPayload = e.payload && Object.keys(e.payload).length > 0
        const final = e.status === 'run_completed'
        const outcome = final ? OUTCOME_NODE[e.payload?.decision as string] ?? 'bg-pine ring-pine/30' : null
        return (
          <li key={e.seq} className="relative">
            <span
              data-node
              aria-hidden
              className={cn(
                'absolute rounded-full',
                final ? `-left-[35px] top-2 size-[22px] ring-4 ${outcome}` : '-left-[30px] top-3 size-3 border-2 border-pine bg-white',
              )}
            />
            <div data-node-text>
              <button
                type="button"
                className={cn('grid w-full grid-cols-[72px_88px_1fr] items-start gap-3 rounded-lg px-2 py-2 text-left font-mono text-[11.5px] transition-colors duration-200 hover:bg-ink-800 sm:grid-cols-[80px_96px_130px_1fr]', !hasPayload && 'cursor-default')}
                onClick={() => hasPayload && setOpen(open === e.seq ? null : e.seq)}
                aria-expanded={hasPayload ? open === e.seq : undefined}
              >
                <span className="text-ink-400 tnum">{clock(e.ts)}</span>
                <span className="text-ink-200">{e.stage}</span>
                <span className={cn('hidden sm:block', STATUS_STYLE[e.status], final && 'font-semibold')}>{e.status}</span>
                <span className="col-span-3 flex min-w-0 items-start gap-1 font-sans text-[12.5px] text-ink-300 sm:col-span-1">
                  {hasPayload && <ChevronRight className={cn('mt-0.5 size-3 shrink-0 transition-transform duration-200', open === e.seq && 'rotate-90')} />}
                  <span className="line-clamp-2">{e.detail}</span>
                </span>
              </button>
              {open === e.seq && (
                <pre className="scrollbar-thin mx-2 mb-2 max-h-80 overflow-auto rounded-lg bg-ink-800 p-3 font-mono text-[11px] leading-relaxed text-ink-300 ring-1 ring-ink-700">
                  {JSON.stringify(e.payload, null, 2)}
                </pre>
              )}
            </div>
            {i === events.length - 1 && <span className="sr-only">End of the audit trail.</span>}
          </li>
        )
      })}
    </ol>
  )
}
