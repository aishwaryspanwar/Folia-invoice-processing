import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { Check, ChevronDown, Loader2, Minus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import type { StageState, StreamState } from '@/lib/sse'
import type { StageKey } from '@/lib/types'
import { DUR, EASE } from '@/lib/motion'
import { cn, prefersReducedMotion } from '@/lib/utils'
import { SegMeter } from './Meters'
import { StagePayload } from './StagePayload'
import { STAGES } from './stages'

gsap.registerPlugin(useGSAP)


/* eslint-disable @typescript-eslint/no-explicit-any -- stage payloads and rule evidence are free-form JSON whose shape differs per stage; they are read field by field where shown */
/** Auto-expand a finished stage only when it found something worth showing. */
function noteworthy(key: StageKey, p: Record<string, any>): boolean {
  switch (key) {
    case 'verify':
      return p.trust_level !== 'high'
    case 'normalize':
      return !!p.tax_inclusive
    case 'vendor':
      return !p.resolved || p.method !== 'gstin' || p.vendor?.approved === false
    case 'po_match':
      return p.match_type !== 'explicit'
    case 'reconcile':
      return !!p.performed && (!p.header?.within_balance ||
        (p.lines ?? []).some((l: any) => l.price_status === 'over' || l.price_status === 'within' || !l.qty_ok))
    case 'duplicates':
      return !!p.is_duplicate
    default:
      return false
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function Indicator({ state }: { state: StageState }) {
  const base = 'relative z-10 grid size-7 shrink-0 place-items-center rounded-full ring-1 transition-colors duration-300'
  switch (state) {
    case 'running':
      return <span className={cn(base, 'pulse-ring bg-accent/15 text-accent ring-accent/60')}><Loader2 className="size-3.5 animate-spin" /></span>
    case 'done':
      return <span data-pop className={cn(base, 'btn-glow text-white ring-accent/60')}><Check className="size-3.5" strokeWidth={3} /></span>
    case 'failed':
      return <span data-pop className={cn(base, 'bg-bad/20 text-bad ring-bad/60')}><X className="size-3.5" strokeWidth={3} /></span>
    case 'skipped':
      return <span className={cn(base, 'bg-white/5 text-ink-500 ring-white/10')}><Minus className="size-3.5" /></span>
    default:
      return <span className={cn(base, 'bg-ink-900 text-ink-500 ring-white/10')}><span className="size-1.5 rounded-full bg-ink-600" /></span>
  }
}

/**
 * Expanding detail panel.
 * Origin awareness: grows downward out of the row that owns it (transform-origin top).
 * Interruptible: it always tweens from its current height, so clicking again mid-animation
 * reverses smoothly instead of snapping. Staggering: its list items cascade in.
 */
function Expander({ open, children }: { open: boolean; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const [mounted, setMounted] = useState(open)
  useEffect(() => {
    if (open) setMounted(true)
  }, [open])
  useGSAP(() => {
    const el = ref.current
    if (!el) return
    if (prefersReducedMotion()) {
      gsap.set(el, { height: open ? 'auto' : 0, opacity: open ? 1 : 0 })
      if (!open) setMounted(false)
      return
    }
    if (open) {
      gsap.to(el, { height: 'auto', opacity: 1, scaleY: 1, duration: DUR.medium, ease: EASE.inOut, overwrite: 'auto' })
      gsap.fromTo(el.querySelectorAll('li, tr, dl > div'), { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: DUR.short, stagger: 0.025, ease: EASE.out, delay: 0.08 })
    } else {
      gsap.to(el, { height: 0, opacity: 0, scaleY: 0.96, duration: DUR.short, ease: EASE.inOut, overwrite: 'auto', onComplete: () => setMounted(false) })
    }
  }, { dependencies: [open, mounted], scope: ref })
  if (!mounted) return null
  return (
    <div ref={ref} className="origin-top overflow-hidden" style={{ height: 0, opacity: 0 }}>
      <div className="mt-3 rounded-[20px] bg-white/[0.035] p-4 ring-1 ring-white/[0.04]">{children}</div>
    </div>
  )
}

function StageRow({ index, stage, info, isLast }: {
  index: number
  stage: (typeof STAGES)[number]
  info: StreamState['stages'][StageKey]
  isLast: boolean
}) {
  const state: StageState = info?.state ?? 'pending'
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLLIElement>(null)
  const hasPayload = !!info && Object.keys(info.payload ?? {}).length > 0

  useEffect(() => {
    if (state === 'failed' || (state === 'done' && info && noteworthy(stage.key, info.payload))) setOpen(true)
  }, [state, stage.key, info])

  useGSAP(() => {
    if (prefersReducedMotion() || state === 'pending' || !ref.current) return
    const q = (sel: string) => ref.current?.querySelector(sel)
    const tl = gsap.timeline()
    if (state === 'running') {
      const body = q('[data-body]')
      if (body) tl.fromTo(body, { opacity: 0.35, x: -6 }, { opacity: 1, x: 0, duration: 0.3, ease: 'power3.out' })
      return
    }
    const pop = q('[data-pop]')
    const line = q('[data-line]')
    const detail = q('[data-detail]')
    // squash & stretch: the check lands, flattens, and springs back (follow-through)
    if (pop) {
      tl.fromTo(pop, { scale: 0.3 }, { scale: 1.08, duration: DUR.short, ease: EASE.out })
        .to(pop, { scaleX: 1.22, scaleY: 0.78, duration: 0.07, ease: 'power1.out' })
        .to(pop, { scaleX: 1, scaleY: 1, scale: 1, duration: 0.6, ease: EASE.settle })
    }
    if (line) tl.fromTo(line, { scaleY: 0 }, { scaleY: 1, duration: 0.35, ease: 'power3.out', transformOrigin: 'top' }, 0)
    if (detail) tl.fromTo(detail, { opacity: 0, y: 3 }, { opacity: 1, y: 0, duration: 0.3 }, 0.05)
  }, { dependencies: [state], scope: ref })

  return (
    <li ref={ref} className="relative flex gap-3.5 pb-1">
      {!isLast && (
        <span className="absolute left-[13.5px] top-8 bottom-0 w-px bg-white/[0.07]" aria-hidden>
          <span data-line className={cn('absolute inset-0 origin-top', state === 'done' ? 'bg-gradient-to-b from-accent to-accent-deep/60' : state === 'failed' ? 'bg-bad/50' : 'scale-y-0')} />
        </span>
      )}
      <Indicator state={state} />
      <div data-body className={cn('min-w-0 flex-1 pb-4', state === 'pending' && 'opacity-45')}>
        <button
          type="button"
          disabled={!hasPayload}
          onClick={() => setOpen((o) => !o)}
          className="flex w-full items-start justify-between gap-3 text-left"
          aria-expanded={open}
        >
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-ink-500 tnum">{String(index + 1).padStart(2, '0')}</span>
              <span className={cn('text-[14px] font-semibold', state === 'running' ? 'text-accent-soft' : 'text-ink-100')}>{stage.label}</span>
            </div>
            <p data-detail className={cn('mt-0.5 text-[12.5px] leading-snug', state === 'failed' ? 'text-bad' : state === 'pending' || state === 'running' ? 'text-ink-500' : 'text-ink-300')}>
              {state === 'pending' || state === 'running' ? stage.blurb : info?.detail}
            </p>
          </div>
          {hasPayload && <ChevronDown className={cn('mt-1 size-4 shrink-0 text-ink-500 transition-transform', open && 'rotate-180')} />}
        </button>
        {hasPayload && <Expander open={open}><StagePayload stage={stage.key} payload={info!.payload} /></Expander>}
      </div>
    </li>
  )
}

export function PipelineStepper({ stream }: { stream: StreamState }) {
  const done = STAGES.filter((s) => ['done', 'failed', 'skipped'].includes(stream.stages[s.key]?.state ?? '')).length
  return (
    <div>
      <div className="mb-6 flex items-center gap-4">
        <SegMeter value={done / STAGES.length} segments={STAGES.length} height={22} className="flex-1" label="Pipeline progress" />
        <span className="text-[13px] text-ink-400 tnum">{done}/{STAGES.length}</span>
      </div>
      <ol>
        {STAGES.map((s, i) => (
          <StageRow key={s.key} index={i} stage={s} info={stream.stages[s.key]} isLast={i === STAGES.length - 1} />
        ))}
      </ol>
    </div>
  )
}
