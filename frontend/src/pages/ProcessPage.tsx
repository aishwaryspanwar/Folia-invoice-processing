import { useGSAP } from '@gsap/react'
import { useMutation, useQuery } from '@tanstack/react-query'
import gsap from 'gsap'
import { Check, FileUp, Info, Play } from 'lucide-react'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { DecisionBadge } from '@/components/DecisionBadge'
import { Loading, Skeleton } from '@/components/ui/skeleton'
import { SectionHeader } from '@/components/Meters'
import { FoliageBackdrop } from '@/components/FoliageBackdrop'
import { HowItWorks } from '@/components/HowItWorks'
import { ScenarioCheck } from '@/components/ScenarioCheck'
import { Ring } from '@/components/Ring'
import { Tip } from '@/components/Tip'
import { api } from '@/lib/api'
import { DECISION_META, inr } from '@/lib/format'
import type { Decision, Scenario } from '@/lib/types'
import { PLAY_INTRO, whenIntroDone } from '@/lib/intro'
import { cn, prefersReducedMotion } from '@/lib/utils'

gsap.registerPlugin(useGSAP)

// the demo script's order (README), then the remaining scenarios
const DEMO_ORDER = ['S1', 'S3', 'S4', 'S5', 'S6', 'S7', 'S2', 'S8', 'S9']

function Dropzone() {
  const nav = useNavigate()
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const m = useMutation({
    mutationFn: api.upload,
    onSuccess: ({ run_id }) => nav(`/runs/${run_id}`),
    onError: (e: Error) => toast.error('Upload failed', { description: e.message }),
  })
  const pick = (f: File | undefined) => {
    if (!f) return
    if (!f.name.toLowerCase().endsWith('.pdf')) {
      toast.error('PDF only', { description: 'Drop a vendor invoice in PDF format.' })
      return
    }
    m.mutate(f)
  }
  const title = m.isPending ? 'Uploading' : over ? 'Release to upload' : 'Drop an invoice PDF'
  return (
    <button
      type="button"
      onClick={() => input.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]) }}
      disabled={m.isPending}
      aria-busy={m.isPending}
      className={cn(
        'group relative flex w-full items-center gap-4 rounded-full bg-white/[0.07] p-2 pr-6 text-left ring-1 transition-[background-color,box-shadow] duration-200 ease-out-cubic disabled:cursor-wait',
        over ? 'bg-lime/15 ring-transparent shadow-[0_0_0_4px_rgb(178_237_151/0.18),0_0_40px_rgb(178_237_151/0.35)]' : 'ring-white/15 hover:bg-white/[0.1] hover:ring-white/45',
      )}
    >
      {/* drag-over: a marching dashed lime border */}
      {over && <span aria-hidden className="drop-dashes pointer-events-none absolute inset-0 rounded-full" />}
      {/* hover: the icon circle pulses once */}
      <span className={cn('grid size-14 shrink-0 place-items-center rounded-full btn-lime transition-transform duration-300 ease-out-cubic group-hover:animate-[pulse-once_300ms_ease-out_1]', over && '-translate-y-1 scale-110')}>
        {m.isPending ? <Ring className="size-5 text-forest" /> : <FileUp className="size-5 text-forest" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-medium text-white" aria-live="polite">{title}</span>
        <span className="mt-0.5 block text-[13px] text-white/70">{over ? 'PDF, up to 15 MB' : 'or click to browse'}</span>
      </span>
      <input ref={input} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
    </button>
  )
}

// scenarios run from this tab: only those get the "Ran" chip
const RAN_KEY = 'folia:ran'
const ranThisSession = (): string[] => {
  try { return JSON.parse(sessionStorage.getItem(RAN_KEY) || '[]') } catch { return [] }
}
const markRan = (id: string) => {
  try { sessionStorage.setItem(RAN_KEY, JSON.stringify([...new Set([...ranThisSession(), id])])) } catch { /* storage blocked */ }
}

/** One scenario: title, amount and the expected result. The description shows on hover or focus. */
function ScenarioCard({ s, next, last }: { s: Scenario; next: boolean; last?: Decision | null }) {
  const nav = useNavigate()
  const [done, setDone] = useState(false)
  const m = useMutation({
    mutationFn: () => api.runDemo(s.id),
    onSuccess: ({ run_id }) => {
      markRan(s.id)
      setDone(true) // the check pops in, then the run page opens
      window.setTimeout(() => nav(`/runs/${run_id}`), prefersReducedMotion() ? 0 : 280)
    },
    onError: (e: Error) => toast.error('Could not start run', { description: e.message }),
  })
  const ran = last && ranThisSession().includes(s.id)
  // Fitts's law: the whole card is the target, not a small icon in its corner.
  return (
    <button
      data-card
      data-scroll-reveal
      type="button"
      onClick={() => m.mutate()}
      disabled={m.isPending || done}
      aria-label={`Run scenario ${s.id}: ${s.title}. Expected: ${DECISION_META[s.expected].label}.`}
      aria-describedby={`desc-${s.id}`}
      className={cn(
        'glass lift group relative flex flex-col p-6 text-left hover:border-pine/20 hover:shadow-[0_24px_50px_-28px_rgb(19_44_36/0.45)] focus-visible:border-pine/20 disabled:cursor-wait',
        next && 'border-pine shadow-[0_0_0_1px_var(--color-pine),0_24px_50px_-30px_rgb(57_123_104/0.55)]',
      )}
    >
      <span className="flex items-center gap-2">
        <span className="rounded-full bg-ink-800 px-2.5 py-1 font-mono text-[11px] text-ink-300 ring-1 ring-ink-700">{s.id}</span>
        {next && <span className="rounded-full bg-lime px-2.5 py-1 text-[11px] font-semibold text-forest">Next up</span>}
        {ran && !next && (
          <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium', last === s.expected ? 'bg-ok/10 text-ok' : 'bg-bad/10 text-bad')} title={`Last run: ${DECISION_META[last].label}`}>
            <Check className="size-3" /> Ran
          </span>
        )}
      </span>
      <span className="mt-4 block font-display text-[19px] font-medium tracking-tight">{s.title}</span>
      {/* hidden until hover or keyboard focus (always shown on touch screens); screen readers get it as the description */}
      <span
        id={`desc-${s.id}`}
        className="mt-2 line-clamp-2 block min-h-[2lh] translate-y-1 text-[14px] leading-relaxed text-ink-400 opacity-0 transition-[opacity,transform] duration-200 ease-out-cubic group-hover:translate-y-0 group-hover:opacity-100 group-focus-visible:translate-y-0 group-focus-visible:opacity-100 [@media(hover:none)]:translate-y-0 [@media(hover:none)]:opacity-100"
      >
        {s.description}
      </span>
      <span className="mt-4 flex items-end justify-between gap-3">
        <span>
          <span className="block font-display text-[24px] font-medium tracking-tight tnum">{inr(s.total)}</span>
          <span className="mt-1.5 block"><DecisionBadge decision={s.expected} /></span>
        </span>
        {/* Doherty threshold: acknowledge the press immediately, well under 400 ms */}
        <span className={cn('grid size-11 place-items-center rounded-full transition-[background-color,color,box-shadow] duration-200 ease-out-cubic', m.isPending || done ? 'btn-lime' : 'bg-ink-800 text-forest ring-1 ring-ink-700 group-hover:btn-lime group-hover:ring-0 group-focus-visible:btn-lime')}>
          {done
            ? <Check className="size-4 animate-[pop-in_250ms_ease-out]" />
            : m.isPending ? <Ring className="size-4" /> : <Play className="size-4 transition-transform duration-200 ease-out-cubic group-hover:scale-110" />}
        </span>
      </span>
    </button>
  )
}

/** One headline line inside its own mask, padded so descenders and the italic overhang are never clipped. */
function MaskedLine({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <span className="-mx-[0.15em] -mb-[0.16em] block overflow-hidden px-[0.15em] pb-[0.16em]">
      <span data-line className={cn('block', className)}>{children}</span>
    </span>
  )
}

function ScenarioCardSkeleton() {
  return (
    <div className="glass p-6">
      <Skeleton className="h-6 w-12 rounded-full" />
      <Skeleton className="mt-5 h-6 w-2/3" />
      <Skeleton className="mt-3 h-4 w-full" />
      <Skeleton className="mt-2 h-4 w-4/5" />
      <div className="mt-7 flex items-end justify-between">
        <Skeleton className="h-8 w-36" />
        <Skeleton className="size-11 rounded-full" />
      </div>
    </div>
  )
}

export function ProcessPage() {
  const { data: scenarios = [], isLoading } = useQuery({ queryKey: ['demo-invoices'], queryFn: api.demoInvoices })
  const { data: runs } = useQuery({ queryKey: ['runs-scenarios'], queryFn: () => api.runs({ page_size: 200 }) })
  // Frequency of use: the most common action here is "run the next demo scenario", so surface it.
  const done = new Set((runs?.items ?? []).map((r) => r.scenario_id).filter(Boolean))
  // latest decision per scenario (runs come newest first)
  const lastDecision: Record<string, Decision | null> = {}
  for (const r of runs?.items ?? []) if (r.scenario_id && !(r.scenario_id in lastDecision)) lastDecision[r.scenario_id] = r.decision
  const nextId = DEMO_ORDER.find((id) => !done.has(id))
  const hero = useRef<HTMLDivElement>(null)

  // Landing reveal: the foliage fades up out of the dark forest base, the headline lines slide up out of their masks one after
  // another (the lime line also comes into focus), then the subtitle and the drop zone rise in.
  // It waits for the first-visit intro to lift; after an intro, the header's logo and nav drop in last.
  useGSAP(() => {
    if (prefersReducedMotion()) return
    const tl = gsap.timeline({ paused: true, defaults: { ease: 'expo.out' } })
      .from('[data-line]', { yPercent: 115, rotate: 2, duration: 1.1, stagger: 0.09, clearProps: 'transform' }, 0)
      .from('[data-line-accent]', { filter: 'blur(12px)', opacity: 0, duration: 1.2, ease: 'power2.out', clearProps: 'filter,opacity' }, 0.2)
      .from('[data-hero-rise]', { opacity: 0, y: 24, duration: 0.9, stagger: 0.12, clearProps: 'opacity,transform' }, 0.4)
    if (PLAY_INTRO) {
      // the logo tile arrives from the intro itself; the wordmark and the nav pill drop in after the drop zone
      tl.from(document.querySelectorAll('header a[href="/"] > span:last-child, header nav'), { opacity: 0, y: -14, duration: 0.7, stagger: 0.06, clearProps: 'opacity,transform' }, 0.62)
    }
    tl.from('.foliage canvas', { opacity: 0, duration: 1.1, ease: 'power2.out', clearProps: 'opacity' }, PLAY_INTRO ? 0.6 : 0)
    whenIntroDone(() => tl.play())
  }, { scope: hero })

  return (
    <div className="space-y-16">
      {/* full-bleed forest hero over drifting foliage; the backdrop runs up behind the nav bar. One message, one action. */}
      {/* fills exactly the screen below the nav on every device, content centred vertically */}
      <section ref={hero} className="relative -mt-10 !mb-0 flex min-h-[calc(100svh-var(--header-h))] flex-col justify-center py-14 lg:py-20">
        {/* parallax: the foliage lags behind the scroll while the copy lifts away a little faster */}
        <div data-parallax="0.35" className="pointer-events-none absolute -top-[var(--header-h)] bottom-0 left-1/2 w-screen -translate-x-1/2">
          <FoliageBackdrop className="inset-0" />
        </div>
        {/* a soft dark pool behind the centred copy, so it reads over the brightest foliage */}
        <div aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 h-[80%] w-[min(1100px,100vw)] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(12_30_25/0.55),transparent)]" />
        {/* everything centred: the headline, one line, the one action */}
        <div data-parallax="-0.18" className="on-forest relative mx-auto flex flex-col items-center text-center text-white">
          <h1 className="text-[44px] font-medium leading-[1.0] sm:text-[60px] lg:text-[76px] xl:text-[88px]">
            <MaskedLine>Every invoice,</MaskedLine>
            <MaskedLine>from PDF to decision</MaskedLine>
            <span data-line-accent className="block">
              <MaskedLine className="font-serif font-normal italic tracking-normal text-lime">you can explain.</MaskedLine>
            </span>
          </h1>
          <p data-hero-rise className="mt-7 max-w-xl text-[17px] leading-relaxed text-white/85 lg:text-[19px]">
            AI reads it. Rules decide. People handle the rest.
          </p>
          <div data-hero-rise className="mt-9 w-full max-w-md"><Dropzone /></div>
        </div>
      </section>

      {/* one block, so the page's vertical spacing never opens a gap between the forest and its fade */}
      <div className="!mb-6">
        <HowItWorks />
        {/* forest eases into the light page instead of a hard cut */}
        <div aria-hidden className="relative left-1/2 h-[120px] w-screen -translate-x-1/2 bg-gradient-to-b from-forest to-ink-950" />
      </div>

      <section>
        <div data-scroll-reveal>
          <SectionHeader
            index={1}
            title="Or try a demo invoice"
            right={
              <span className="flex items-center gap-2 text-[13px] text-ink-500">
                Badge shows the expected result
                <Tip text="Run them in order: S4 builds on S3." className="grid size-8 place-items-center rounded-full text-ink-400 hover:text-forest">
                  <Info className="size-4" aria-label="Run order" />
                </Tip>
              </span>
            }
          />
        </div>
        {isLoading ? (
          <Loading label="Loading demo invoices" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }, (_, i) => <ScenarioCardSkeleton key={i} />)}
          </Loading>
        ) : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {scenarios.map((s) => <ScenarioCard key={s.id} s={s} next={s.id === nextId} last={lastDecision[s.id]} />)}
          </div>
        )}
      </section>

      <div data-scroll-reveal><ScenarioCheck /></div>
    </div>
  )
}
