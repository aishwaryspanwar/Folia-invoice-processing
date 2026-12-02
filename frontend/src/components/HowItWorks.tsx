import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Tip } from '@/components/Tip'
import { DotMatrix } from '@/lib/dotMatrix'
import { cn, prefersReducedMotion } from '@/lib/utils'

const STEPS = [
  { title: 'Ingest', text: 'Drop a PDF. We fingerprint it.', tags: ['PDF', 'SHA-256', 'Scan check'] },
  { title: 'Extract', text: 'AI reads every field.', tags: ['Gemini', 'Schema', 'Fields'] },
  { title: 'Verify', text: 'Every number re-checked.', tags: ['Arithmetic', 'GST', 'Trust score'] },
  { title: 'Match', text: 'Invoice matched to its PO.', tags: ['Vendor', 'PO', 'Balance'] },
  { title: 'Guard', text: 'Duplicates and fraud caught.', tags: ['Duplicates', 'Bank', 'Policy'], link: { to: '/review', label: 'Open the review queue' } },
  { title: 'Decide', text: 'Approve, hold or reject. Logged.', tags: ['Decision', 'Review', 'Audit'], link: { to: '/ledger', label: 'See the ledger' } },
]
const N = STEPS.length
const pad = (i: number) => String(i + 1).padStart(2, '0')

// The dial: a big circle whose centre sits off-screen to the left. Radius as a fraction of the stage height; the
// visible rim sits a fixed fraction of the width in. Nodes are DIAL_STEP_DEG apart and the whole dial turns with scroll.
const DIAL_R = 0.9
const DIAL_STEP_DEG = 18
const rimX = (w: number) => Math.min(220, Math.max(110, w * 0.15))
const STEP_GAP = 0.85 // steps are 85% of the stage height apart, so only the active one shows at rest
// faint dot grid over forest, in place of the stripes
const DOT_GRID = {
  backgroundColor: 'var(--color-forest)',
  backgroundImage: 'radial-gradient(circle, rgb(255 255 255 / 0.06) 1px, transparent 1.2px)',
  backgroundSize: '24px 24px',
}

function useWide() {
  const query = '(min-width: 768px)'
  const [wide, setWide] = useState(() => window.matchMedia(query).matches)
  useEffect(() => {
    const mq = window.matchMedia(query)
    const update = () => setWide(mq.matches)
    mq.addEventListener('change', update)
    return () => mq.removeEventListener('change', update)
  }, [])
  return wide
}

/** The slim row on top: label, short heading, step counter. */
function HeaderRow({ id, active, className }: { id: string; active: number; className?: string }) {
  return (
    <div className={cn('relative z-10 bg-forest', className)}>
      <div className="flex h-14 items-center gap-4 px-4 pr-[calc(1rem+var(--scrollbar-w,0px))] sm:px-6 sm:pr-[calc(1.5rem+var(--scrollbar-w,0px))] lg:px-10 lg:pr-[calc(2.5rem+var(--scrollbar-w,0px))]">
        <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-lime" />
        <p className="hidden shrink-0 text-[11px] font-medium uppercase tracking-[0.18em] text-white/70 sm:block">How it works</p>
        <h2 id={id} className="truncate text-[20px] font-medium leading-none text-paper">
          From PDF to <span className="font-serif font-normal italic text-lime">decision.</span>
        </h2>
        <p aria-hidden className="ml-auto shrink-0 font-mono text-[13px] tnum">
          <span className="text-paper">{pad(active)}</span> <span className="text-white/55">/ {pad(N - 1)}</span>
        </p>
      </div>
      {/* fade under the row so step text never collides with it */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-full h-10 bg-gradient-to-b from-forest to-transparent" />
    </div>
  )
}

// one line each, shown as a tooltip on hover or focus
const TAG_TIPS: Record<string, string> = {
  PDF: 'Digital or scanned, up to 15 MB.',
  'SHA-256': 'A fingerprint of the file, so re-uploads are spotted.',
  'Scan check': 'Tells a scanned image from a digital PDF.',
  Gemini: 'The AI model that reads the invoice.',
  Schema: 'A fixed set of fields; nothing guessed.',
  Fields: 'Vendor, GSTIN, lines, tax, totals, bank.',
  Arithmetic: 'Lines, subtotal, tax and total must add up.',
  GST: 'GSTIN format and CGST, SGST or IGST split.',
  'Trust score': 'How far the read values can be trusted.',
  Vendor: 'Matched to the approved vendor master.',
  PO: 'Matched to an open purchase order.',
  Balance: 'Never bill more than the PO has left.',
  Duplicates: 'Same invoice seen before, even reworded.',
  Bank: 'Bank details must match the vendor master.',
  Policy: '17 rules, each with a severity.',
  Decision: 'Approved, held for a person, or rejected.',
  Review: 'Anything uncertain goes to a person.',
  Audit: 'Every step and reason is recorded.',
}

function Tags({ tags }: { tags: string[] }) {
  return (
    <ul className="mt-6 flex flex-wrap gap-2" aria-label="Covers">
      {tags.map((t) => (
        <Tip key={t} as="li" text={TAG_TIPS[t] ?? t} className="tag-pill rounded-full px-3 py-1 text-[12.5px] text-white/75 ring-1 ring-inset ring-white/20">
          {t}
        </Tip>
      ))}
    </ul>
  )
}

function StepBody({ i, big }: { i: number; big?: boolean }) {
  const s = STEPS[i]
  return (
    <>
      <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-lime">Step {pad(i)}</p>
      <h3 className={cn('mt-3 font-semibold leading-none tracking-[-0.02em] text-paper', big ? 'text-[48px] lg:text-[64px]' : 'text-[36px]')}>{s.title}</h3>
      <p className="mt-4 text-[16px] leading-relaxed text-white/60">{s.text}</p>
      <Tags tags={s.tags} />
      {s.link && (
        <Link to={s.link.to} className="link-grow mt-6 inline-flex items-center gap-1.5 text-[14px] font-medium text-lime">
          {s.link.label} <span aria-hidden className="link-arrow">→</span>
        </Link>
      )}
    </>
  )
}

/* ---- 768px and up: a pinned stage; scroll turns the dial, moves the steps and re-forms the dot shape ---- */
function PinnedSteps() {
  const section = useRef<HTMLElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const arc = useRef<HTMLSpanElement>(null)
  const dot = useRef<HTMLSpanElement>(null)
  const nodes = useRef<(HTMLSpanElement | null)[]>([])
  const nums = useRef<(HTMLSpanElement | null)[]>([])
  const items = useRef<(HTMLLIElement | null)[]>([])
  const [active, setActive] = useState(0)

  useEffect(() => {
    const sec = section.current
    const cv = canvas.current
    const st = stage.current
    if (!sec || !cv || !st) return
    const reduced = prefersReducedMotion()
    const matrix = new DotMatrix(cv, {
      reduced,
      // the strokes sit inset in their box, so a box of ~0.78 of the height draws a shape of ~60%
      sizeOf: (w, h) => Math.min(h * 0.78, w * 0.8),
      centreX: (w) => w * 0.55,
    })
    let raf = 0
    let visible = false
    let current = -1
    let shown = 0 // the eased step position everything is drawn at
    let last = 0
    let lastTarget = -1
    let stillSince = 0
    let w = 0
    let h = 0

    const layout = () => {
      w = st.clientWidth
      h = st.clientHeight
      const R = h * DIAL_R
      const cx = rimX(w) - R
      if (arc.current) Object.assign(arc.current.style, { width: `${R * 2}px`, height: `${R * 2}px`, left: `${cx - R}px`, top: `${h / 2 - R}px` })
      if (dot.current) Object.assign(dot.current.style, { left: `${rimX(w)}px`, top: `${h / 2}px` })
      matrix.layout()
    }

    const tick = (now: number) => {
      raf = 0
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60
      last = now
      const r = sec.getBoundingClientRect()
      const travel = Math.max(1, r.height - window.innerHeight)
      const raw = Math.min(1, Math.max(0, -r.top / travel)) * (N - 1)
      // once the scroll is still for a moment, settle on the nearest step so its node sits on the lime dot
      if (Math.abs(raw - lastTarget) > 0.0005) { lastTarget = raw; stillSince = now }
      const target = now - stillSince > 150 ? Math.round(raw) : raw
      // ease on top of Lenis so the dial glides; reduced motion follows the scroll directly
      shown = reduced ? target : shown + (target - shown) * (1 - Math.exp(-dt * 7))
      if (Math.abs(target - shown) < 0.0005) shown = target

      // dial: the nodes and numbers ride the arc; numbers lean with the curve and stand upright at the dot
      const R = h * DIAL_R
      const cx = rimX(w) - R
      const cy = h / 2
      for (let i = 0; i < N; i++) {
        const d = i - shown
        const a = (d * DIAL_STEP_DEG * Math.PI) / 180
        const cos = Math.cos(a)
        const sin = Math.sin(a)
        const node = nodes.current[i]
        if (node) node.style.transform = `translate(${cx + R * cos}px, ${cy + R * sin}px) translate(-50%, -50%)`
        const num = nums.current[i]
        if (num) {
          const near = Math.max(0, 1 - Math.abs(d))
          const rr = R + 22
          num.style.transform = `translate(${cx + rr * cos}px, ${cy + rr * sin}px) translateY(-50%) rotate(${a}rad) scale(${0.7 + 0.3 * near})`
          num.style.opacity = String(Math.abs(a) > Math.PI / 2 ? 0 : 1)
        }
      }
      // step text: 85% of the height apart; blur and fade with distance from the active position
      items.current.forEach((el, i) => {
        if (!el) return
        const d = i - shown
        const ad = Math.abs(d)
        el.style.transform = `translateY(-50%) translateY(${d * STEP_GAP * h}px)`
        el.style.opacity = String(1 - Math.min(1, ad) * 0.8)
        el.style.filter = ad < 0.01 ? 'none' : `blur(${Math.min(8, ad * 8).toFixed(2)}px)`
      })
      const k = Math.round(shown)
      if (k !== current) { current = k; setActive(k); matrix.setStep(k, now) }
      matrix.tick(now)

      if (visible && !document.hidden) raf = requestAnimationFrame(tick)
    }
    const play = () => { if (!raf && visible && !document.hidden) { last = 0; raf = requestAnimationFrame(tick) } }

    layout()
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; play() }, { rootMargin: '200px 0px' })
    io.observe(sec)
    const ro = new ResizeObserver(() => { layout(); if (!raf) tick(performance.now()) })
    ro.observe(st)
    document.addEventListener('visibilitychange', play)
    return () => { if (raf) cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); document.removeEventListener('visibilitychange', play) }
  }, [])

  return (
    // the steps are 85svh of scroll apart; the stage stays pinned while the page scrolls past
    <section ref={section} data-surface="dark" aria-labelledby="how-title" className="relative left-1/2 w-screen -translate-x-1/2" style={{ height: `${(N - 1) * STEP_GAP * 100 + 100}svh` }}>
      <div ref={stage} className="on-forest sticky top-0 h-[100svh] overflow-hidden" style={DOT_GRID}>
        {/* the dot shape: from 44% of the width to the right edge, a soft moss glow behind it */}
        <div aria-hidden className="pointer-events-none absolute inset-y-0 left-[44%] right-[var(--scrollbar-w,0px)]">
          <div className="absolute left-[55%] top-1/2 size-[80svh] -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ background: 'radial-gradient(closest-side, rgb(38 63 55 / 0.85), rgb(38 63 55 / 0) 100%)' }} />
          <canvas ref={canvas} className="absolute inset-0 h-full w-full" />
        </div>

        {/* the dial */}
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <span ref={arc} className="absolute rounded-full border border-white/12" />
          {STEPS.map((_, i) => (
            <span key={i} ref={(el) => { nodes.current[i] = el }} className="absolute left-0 top-0 size-1.5 rounded-full border border-white/40 bg-forest" />
          ))}
          {STEPS.map((_, i) => (
            <span
              key={i}
              ref={(el) => { nums.current[i] = el }}
              className={cn('absolute left-0 top-0 origin-left font-mono text-[20px] leading-none tnum transition-colors duration-300', i === active ? 'font-bold text-paper' : 'text-white/55')}
            >
              {pad(i)}
            </span>
          ))}
          <span ref={dot} className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-lime shadow-[0_0_14px_2px_rgb(178_237_151/0.7)]" />
        </div>

        {/* step text: all six are real text in an ordered list; the loop only moves them */}
        <ol className="absolute inset-y-0 left-[25vw] w-[min(420px,30vw)]" aria-label="How Folia works, in six steps">
          {STEPS.map((s, i) => (
            <li key={s.title} ref={(el) => { items.current[i] = el }} aria-current={i === active ? 'step' : undefined} className="absolute inset-x-0 top-1/2 will-change-transform">
              <StepBody i={i} big />
            </li>
          ))}
        </ol>

        <HeaderRow id="how-title" active={active} className="absolute inset-x-0 top-[var(--header-h)]" />
      </div>
    </section>
  )
}

/* ---- phones: the steps stacked, each shape forming above its text as it scrolls into view ---- */
function StackedSteps() {
  const canvases = useRef<(HTMLCanvasElement | null)[]>([])
  const items = useRef<(HTMLLIElement | null)[]>([])
  const [active, setActive] = useState(0)

  useEffect(() => {
    const reduced = prefersReducedMotion()
    const matrices = canvases.current.map((c, i) => {
      if (!c) return null
      const m = new DotMatrix(c, { reduced, steps: [i], sizeOf: (w) => w * 0.86, stroke: (size) => Math.max(6, size / 14) })
      m.layout()
      return m
    })
    let raf = 0
    const loop = (now: number) => {
      raf = 0
      let moving = false
      matrices.forEach((m) => { if (m?.tick(now)) moving = true })
      if (moving) raf = requestAnimationFrame(loop)
    }
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (!e.isIntersecting) return
        const i = canvases.current.indexOf(e.target as HTMLCanvasElement)
        matrices[i]?.setStep(i, performance.now())
        io.unobserve(e.target)
        if (!raf) raf = requestAnimationFrame(loop)
      })
    }, { rootMargin: '0px 0px -15% 0px' })
    canvases.current.forEach((c) => c && io.observe(c))

    // the counter follows whichever step crosses the middle of the screen
    const spy = new IntersectionObserver((entries) => {
      entries.forEach((e) => { if (e.isIntersecting) setActive(items.current.indexOf(e.target as HTMLLIElement)) })
    }, { rootMargin: '-45% 0px -45% 0px' })
    items.current.forEach((el) => el && spy.observe(el))

    const ro = new ResizeObserver(() => matrices.forEach((m) => m?.layout()))
    canvases.current.forEach((c) => c && ro.observe(c))
    return () => { if (raf) cancelAnimationFrame(raf); io.disconnect(); spy.disconnect(); ro.disconnect() }
  }, [])

  return (
    <section data-surface="dark" aria-labelledby="how-title-stacked" className="on-forest relative left-1/2 w-screen -translate-x-1/2 pb-16" style={DOT_GRID}>
      <HeaderRow id="how-title-stacked" active={active} className="sticky top-[var(--header-h)]" />
      <ol className="mt-6 space-y-16 px-4 sm:px-6" aria-label="How Folia works, in six steps">
        {STEPS.map((s, i) => (
          <li key={s.title} ref={(el) => { items.current[i] = el }}>
            <canvas ref={(el) => { canvases.current[i] = el }} aria-hidden className="mx-auto block aspect-square w-[50vw]" />
            <div className="mt-6">
              <StepBody i={i} />
            </div>
          </li>
        ))}
      </ol>
    </section>
  )
}

export function HowItWorks() {
  return useWide() ? <PinnedSteps /> : <StackedSteps />
}
