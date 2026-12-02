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
        'group flex w-full items-center gap-4 rounded-full bg-ink-850 p-2 pr-6 text-left ring-1 transition-all',
        over ? 'ring-accent bg-accent/10' : 'ring-white/[0.08] hover:ring-accent/50',
      )}
    >
      {/* anticipation: the icon rises and grows while a file hovers, before anything is dropped */}
      <span className={cn('grid size-14 shrink-0 place-items-center rounded-full btn-glow transition-transform duration-300 ease-[cubic-bezier(.34,1.56,.64,1)] group-hover:scale-105', over && '-translate-y-1.5 scale-115')}>
        <FileUp className={cn('size-5 text-white transition-transform duration-300', over && '-translate-y-0.5')} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] font-medium">{m.isPending ? 'Uploading…' : 'Drop an invoice PDF'}</span>
        <span className="mt-0.5 block text-[13px] text-ink-400">or click to browse · stands in for the AP inbox · digital or scanned</span>
      </span>
      <span className="hidden text-[12px] text-ink-500 sm:block">max 15 MB</span>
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
        'glass group relative flex flex-col overflow-hidden p-6 text-left transition-[border-color,box-shadow] duration-200 will-change-transform hover:border-white/15 disabled:cursor-wait',
        next && 'border-accent/50 shadow-[0_0_0_1px_rgb(133_56_253/0.35),0_30px_60px_-30px_rgb(133_56_253/0.6)]',
      )}
    >
      <span aria-hidden className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100" style={{ background: 'radial-gradient(420px circle at var(--sheen-x,50%) var(--sheen-y,50%), rgb(255 255 255 / 0.07), transparent 45%)' }} />
      <span className="flex items-start justify-between gap-3">
        <span className={cn('grid size-12 place-items-center rounded-2xl', s.headline || next ? 'btn-glow' : 'bg-gradient-to-b from-white/[0.1] to-white/[0.03]')}>
          <Icon className="size-5 text-white" strokeWidth={1.6} />
        </span>
        <span className="flex items-center gap-1.5">
          {next && <span className="rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-black">Next up</span>}
          {last && !next && (
            <span className={cn('inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium', last === s.expected ? 'bg-ok/15 text-ok' : 'bg-bad/15 text-bad')} title={`Last run: ${DECISION_META[last].label}`}>
              <Check className="size-3" /> Ran
            </span>
          )}
          {s.headline && (
            <span className="inline-flex items-center gap-1 rounded-full bg-accent/15 px-2.5 py-1 text-[11px] font-medium text-accent-soft">
              <Sparkles className="size-3" /> Edge case
            </span>
          )}
          <span className="rounded-full bg-white/[0.06] px-2.5 py-1 font-mono text-[11px] text-ink-300">{s.id}</span>
        </span>
      </span>
      <span className="mt-5 block text-[19px] font-normal tracking-tight">{s.title}</span>
      <span className="mt-1 block text-[13px] text-ink-500">{s.vendor}</span>
      <span className="mt-3 block flex-1 text-[14px] leading-relaxed text-ink-300">{s.description}</span>
      <span className="mt-5 flex items-end justify-between gap-3">
        <span>
          <span className="block text-[24px] font-light tracking-tight tnum">{inr(s.total)}</span>
          <span className="mt-1.5 flex items-center gap-1.5 text-[11px] text-ink-500">Expect <DecisionBadge decision={s.expected} /></span>
        </span>
        {/* Doherty threshold: acknowledge the press immediately, well under 400 ms */}
        <span className={cn('grid h-11 min-w-11 place-items-center rounded-full px-3 text-[13px] font-medium transition-all', m.isPending ? 'btn-glow text-white' : 'bg-white/[0.07] text-ink-100 group-hover:btn-glow')}>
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
      <section ref={hero} className="grid items-center gap-10 pt-4 lg:grid-cols-[1.1fr_1fr]">
        <div>
          <div data-hero className="mb-6 flex flex-wrap gap-2">
            {['accounts payable', 'AI extraction', 'policy rules', 'audit trail'].map((t) => (
              <span key={t} className="rounded-full bg-accent/15 px-3.5 py-1.5 text-[12px] text-accent-mist/90 ring-1 ring-accent/25">{t}</span>
            ))}
          </div>
          <h1 data-hero className="text-[64px] leading-[0.98] tracking-[-0.035em]">
            <span className="block font-normal">Every invoice,</span>
            <span className="block font-serif text-[68px] font-bold italic tracking-[-0.02em] text-fade">from PDF to decision</span>
            <span className="block font-light text-ink-500">you can explain.</span>
          </h1>
          <p data-hero className="mt-7 max-w-xl text-[16px] font-light leading-relaxed text-ink-300">
            AI reads the invoice. <span className="font-medium text-white">Verification checks the AI’s work.</span> Seventeen
            deterministic policy rules decide — every step, number and reason on the record. Anything uncertain goes to a person.
          </p>
          <div data-hero className="mt-8 max-w-xl"><Dropzone /></div>
        </div>
        <div data-hero className="glass relative h-[440px] overflow-hidden">
          <div className="pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-[radial-gradient(60%_80%_at_50%_100%,rgb(133_56_253/0.35),transparent_70%)]" />
          <ScannerVisual mode="idle" className="absolute inset-0" />
          <div className="pointer-events-none absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-1.5 rounded-full bg-black/60 px-4 py-2 text-[12px] text-ink-300 ring-1 ring-white/10 backdrop-blur">
            Ingest <span className="text-ink-600">·</span> Extract <span className="text-ink-600">·</span> Verify <span className="text-ink-600">·</span> Match <span className="text-ink-600">·</span> <span className="text-accent-soft">Decide</span>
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
              <a href="#check" className="inline-flex items-center gap-0.5 text-accent-soft hover:text-white">Reset or run all below <ArrowDown className="size-3" /></a>
            </p>
          }
        />
        <p className="mb-6 max-w-2xl text-[15px] font-light text-ink-400">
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
