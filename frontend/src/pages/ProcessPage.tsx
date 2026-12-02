import { useGSAP } from '@gsap/react'
import { useMutation, useQuery } from '@tanstack/react-query'
import gsap from 'gsap'
import { ArrowDown, Check, Copy, FileScan, FileUp, Landmark, Layers, Loader2, Play, Receipt, ShieldAlert, Sparkles, SplitSquareHorizontal, UserX } from 'lucide-react'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { DecisionBadge } from '@/components/DecisionBadge'
import { SectionHeader } from '@/components/Meters'
import { ScannerVisual } from '@/components/ScannerVisual'
import { ScenarioCheck } from '@/components/ScenarioCheck'
import { api } from '@/lib/api'
import { DECISION_META, inr } from '@/lib/format'
import type { Decision, Scenario } from '@/lib/types'
import { useTilt } from '@/lib/motion'
import { cn, prefersReducedMotion } from '@/lib/utils'

gsap.registerPlugin(useGSAP)

// the demo script's order (README), then the remaining scenarios
const DEMO_ORDER = ['S1', 'S3', 'S4', 'S5', 'S6', 'S7', 'S2', 'S8', 'S9']

const ICONS: Record<string, typeof Receipt> = {
  S1: Receipt, S2: Layers, S3: SplitSquareHorizontal, S4: SplitSquareHorizontal, S5: Copy,
  S6: Landmark, S7: FileScan, S8: ShieldAlert, S9: UserX,
}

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
  return (
    <button
      type="button"
      onClick={() => input.current?.click()}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); pick(e.dataTransfer.files?.[0]) }}
      className={cn(
        'group flex w-full items-center gap-4 rounded-full bg-white/[0.07] p-2 pr-6 text-left ring-1 transition-all',
        over ? 'bg-lime/15 ring-2 ring-lime' : 'ring-white/15 hover:bg-white/[0.1] hover:ring-lime/60',
      )}
    >
      {/* anticipation: the icon rises and grows while a file hovers, before anything is dropped */}
      <span className={cn('grid size-14 shrink-0 place-items-center rounded-full btn-lime transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] group-hover:scale-105', over && '-translate-y-1.5 scale-115')}>
        <FileUp className={cn('size-5 text-forest transition-transform duration-300', over && '-translate-y-0.5')} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-medium text-white">{m.isPending ? 'Uploading…' : 'Drop an invoice PDF'}</span>
        <span className="mt-0.5 block text-[13px] text-white/65">or click to browse · stands in for the AP inbox · digital or scanned</span>
      </span>
      <span className="hidden text-[12px] text-white/55 sm:block">max 15 MB</span>
      <input ref={input} type="file" accept="application/pdf,.pdf" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
    </button>
  )
}

function ScenarioCard({ s, next, last }: { s: Scenario; next: boolean; last?: Decision | null }) {
  const nav = useNavigate()
  const ref = useRef<HTMLButtonElement>(null)
  const Icon = ICONS[s.id] ?? Receipt
  useTilt(ref, 4) // solid drawing: cards read as physical objects with one consistent light
  const m = useMutation({
    mutationFn: () => api.runDemo(s.id),
    onSuccess: ({ run_id }) => nav(`/runs/${run_id}`),
    onError: (e: Error) => toast.error('Could not start run', { description: e.message }),
  })
  // Fitts's law: the whole card is the target, not a small icon in its corner.
  return (
    <button
      ref={ref}
      data-card
      type="button"
      onClick={() => m.mutate()}
      disabled={m.isPending}
      aria-label={`Run scenario ${s.id}: ${s.title}`}
      className={cn(
        'glass group relative flex flex-col overflow-hidden p-6 text-left transition-[border-color,box-shadow] duration-200 will-change-transform hover:border-pine/40 disabled:cursor-wait',
        next && 'border-pine shadow-[0_0_0_1px_var(--color-pine),0_24px_50px_-30px_rgb(57_123_104/0.55)]',
      )}
    >
      <span aria-hidden className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100" style={{ background: 'radial-gradient(420px circle at var(--sheen-x,50%) var(--sheen-y,50%), rgb(178 237 151 / 0.28), transparent 45%)' }} />
      <span className="flex items-start justify-between gap-3">
        <span className={cn('grid size-12 place-items-center rounded-2xl', s.headline || next ? 'bg-forest text-lime' : 'bg-ink-800 text-forest ring-1 ring-ink-700')}>
          <Icon className="size-5" strokeWidth={1.6} />
        </span>
        <span className="flex items-center gap-1.5">
          {next && <span className="rounded-full bg-lime px-2.5 py-1 text-[11px] font-semibold text-forest">Next up</span>}
          {last && !next && (
            <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium', last === s.expected ? 'bg-ok/10 text-ok' : 'bg-bad/10 text-bad')} title={`Last run: ${DECISION_META[last].label}`}>
              <Check className="size-3" /> Ran
            </span>
          )}
          {s.headline && (
            <span className="inline-flex items-center gap-1 rounded-full bg-lime-soft px-2.5 py-1 text-[11px] font-medium text-pine-deep">
              <Sparkles className="size-3" /> Edge case
            </span>
          )}
          <span className="rounded-full bg-ink-800 px-2.5 py-1 font-mono text-[11px] text-ink-300 ring-1 ring-ink-700">{s.id}</span>
        </span>
      </span>
      <span className="mt-5 block font-display text-[19px] font-medium tracking-tight">{s.title}</span>
      <span className="mt-1 block text-[13px] text-ink-500">{s.vendor}</span>
      <span className="mt-3 block flex-1 text-[14px] leading-relaxed text-ink-300">{s.description}</span>
      <span className="mt-5 flex items-end justify-between gap-3">
        <span>
          <span className="block font-display text-[26px] font-medium tracking-tight tnum">{inr(s.total)}</span>
          <span className="mt-1.5 flex items-center gap-1.5 text-[11px] text-ink-500">Expect <DecisionBadge decision={s.expected} /></span>
        </span>
        {/* Doherty threshold: acknowledge the press immediately, well under 400 ms */}
        <span className={cn('grid h-11 min-w-11 place-items-center rounded-full px-3 text-[13px] font-medium transition-all', m.isPending ? 'btn-lime' : 'bg-ink-800 text-forest ring-1 ring-ink-700 group-hover:btn-lime group-hover:ring-0')}>
          {m.isPending ? <span className="flex items-center gap-2"><Loader2 className="size-4 animate-spin" />Starting…</span> : <Play className="size-4" />}
        </span>
      </span>
    </button>
  )
}

export function ProcessPage() {
  const { data: scenarios = [] } = useQuery({ queryKey: ['demo-invoices'], queryFn: api.demoInvoices })
  const { data: runs } = useQuery({ queryKey: ['runs-scenarios'], queryFn: () => api.runs({ page_size: 200 }) })
  // Frequency of use: the most common action here is "run the next demo scenario", so surface it.
  const done = new Set((runs?.items ?? []).map((r) => r.scenario_id).filter(Boolean))
  // latest decision per scenario (runs come newest first)
  const lastDecision: Record<string, Decision | null> = {}
  for (const r of runs?.items ?? []) if (r.scenario_id && !(r.scenario_id in lastDecision)) lastDecision[r.scenario_id] = r.decision
  const nextId = DEMO_ORDER.find((id) => !done.has(id))
  const grid = useRef<HTMLDivElement>(null)
  const hero = useRef<HTMLDivElement>(null)

  useGSAP(() => {
    if (prefersReducedMotion()) return
    gsap.from('[data-hero]', { opacity: 0, y: 18, duration: 0.6, stagger: 0.08, ease: 'power3.out' })
  }, { scope: hero })

  useGSAP(() => {
    if (prefersReducedMotion() || !scenarios.length) return
    gsap.from('[data-card]', { opacity: 0, y: 18, duration: 0.5, stagger: 0.05, ease: 'power3.out' })
  }, { scope: grid, dependencies: [scenarios.length] })

  return (
    <div className="space-y-16">
      {/* deep forest hero, full-bleed, continuing the header band */}
      <section ref={hero} className="relative -mt-10 pb-20 pt-12 lg:pb-24 lg:pt-16">
        <div aria-hidden className="forest-surface absolute inset-y-0 left-1/2 w-screen -translate-x-1/2" />
        <div className="on-forest relative grid items-center gap-10 text-white lg:grid-cols-[1.15fr_1fr]">
          <div>
            <p data-hero className="mb-7 inline-flex flex-wrap items-center gap-x-2 gap-y-1 rounded-full bg-white/[0.07] px-4 py-1.5 text-[12px] text-white/75 ring-1 ring-white/10">
              {['Accounts payable', 'AI extraction', 'Policy rules', 'Audit trail'].map((t, i) => (
                <span key={t} className="inline-flex items-center gap-2">{i > 0 && <span aria-hidden className="size-1 rounded-full bg-lime/70" />}{t}</span>
              ))}
            </p>
            <h1 data-hero className="text-[44px] font-medium leading-[1.0] sm:text-[60px] lg:text-[72px]">
              <span className="block">Every invoice,</span>
              <span className="block">from PDF to decision</span>
              <span className="block font-serif font-normal italic tracking-normal text-lime">you can explain.</span>
            </h1>
            <p data-hero className="mt-7 max-w-xl text-[16px] leading-relaxed text-white/70">
              AI reads the invoice. <span className="font-medium text-white">Verification checks the AI’s work.</span> Seventeen
              deterministic policy rules decide — every step, number and reason on the record. Anything uncertain goes to a person.
            </p>
            <div data-hero className="mt-9 max-w-xl"><Dropzone /></div>
          </div>
          <div data-hero className="relative h-[340px] overflow-hidden rounded-[24px] bg-white/[0.04] ring-1 ring-white/10 sm:h-[440px]">
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-[radial-gradient(60%_80%_at_50%_100%,rgb(178_237_151/0.18),transparent_70%)]" />
            <ScannerVisual mode="idle" className="absolute inset-0" />
            <div className="pointer-events-none absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-forest/80 px-4 py-2 text-[12px] text-white/70 ring-1 ring-white/10 backdrop-blur">
              Ingest <span className="text-white/30">·</span> Extract <span className="text-white/30">·</span> Verify <span className="text-white/30">·</span> Match <span className="text-white/30">·</span> <span className="text-lime">Decide</span>
            </div>
          </div>
        </div>
      </section>

      <section>
        <SectionHeader
          index={1}
          title="Demo invoices"
          right={
            <p className="flex items-center gap-1.5 text-[12.5px] text-ink-500">
              Order matters — S4 over-bills the PO S3 used.
              <a href="#check" className="inline-flex items-center gap-0.5 font-medium text-pine-deep hover:text-forest">Reset or run all below <ArrowDown className="size-3" /></a>
            </p>
          }
        />
        <p className="mb-6 max-w-2xl text-[16px] text-ink-400">
          Nine real PDFs across three vendor layouts and one noisy scan. Each runs through the live pipeline.
        </p>
        <div ref={grid} className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {scenarios.map((s) => <ScenarioCard key={s.id} s={s} next={s.id === nextId} last={lastDecision[s.id]} />)}
        </div>
      </section>

      <ScenarioCheck />
    </div>
  )
}
