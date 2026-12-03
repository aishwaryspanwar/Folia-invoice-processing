import { useGSAP } from '@gsap/react'
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query'
import gsap from 'gsap'
import { AlertTriangle, CheckCircle2, CircleSlash, MessageSquareWarning, Search } from 'lucide-react'
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CountUp } from '@/components/CountUp'
import { DecisionBadge, TrustMeter } from '@/components/DecisionBadge'
import { PageHeader } from '@/components/Layout'
import { Loading, Skeleton } from '@/components/ui/skeleton'
import { SegGauge, SegMeter } from '@/components/Meters'
import { Tip } from '@/components/Tip'
import { scrollToElement } from '@/lib/smoothScroll'
import { PillGroup } from '@/components/ui/tabs'
import { api } from '@/lib/api'
import { DECISION_META, inr, ms, STATUS_LABEL, timeAgo } from '@/lib/format'
import type { Decision, Stats } from '@/lib/types'
import { cn, prefersReducedMotion } from '@/lib/utils'

gsap.registerPlugin(useGSAP)

const DECISIONS: Decision[] = ['APPROVED', 'APPROVED_WITH_NOTE', 'NEEDS_REVIEW', 'REJECTED']
const TILE_ICON = { APPROVED: CheckCircle2, APPROVED_WITH_NOTE: MessageSquareWarning, NEEDS_REVIEW: AlertTriangle, REJECTED: CircleSlash }

function initials(name: string | null) {
  if (!name) return '?'
  return name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join('')
}

const SEV_LABEL: Record<string, string> = { BLOCK: 'rejected', HOLD: 'held for review', WARN: 'note' }

const SEV_FILL: Record<string, string> = {
  BLOCK: 'linear-gradient(180deg, #e46670, #c23b47)',
  HOLD: 'linear-gradient(180deg, #f3a253, #d9741d)',
  WARN: 'linear-gradient(180deg, #ebc55d, #cf9f22)',
}

/**
 * Every rule that stopped or flagged an invoice. Bars are coloured by severity and all carry a count.
 * Von Restorff: the single most frequent rule (if there is one) is striped in its own colour, with a dark count chip.
 */
const MAX_BARS = 12

function RuleBars({ data: all }: { data: Stats['top_rules'] }) {
  // never drop a rule silently: show the first MAX_BARS and say how many more fired
  const data = all.slice(0, MAX_BARS)
  const hidden = all.slice(MAX_BARS)
  const max = Math.max(1, ...data.map((d) => d.count))
  const leaders = data.filter((d) => d.count === max)
  const top = leaders.length === 1 ? leaders[0].key : null
  return (
    <div>
      <div className="flex items-end gap-2">
        {data.map((d) => {
          const hi = d.key === top
          return (
            <div key={d.key} className="flex min-w-0 max-w-[110px] flex-1 flex-col items-center gap-2" title={`${d.code} ${d.title}: ${d.count} invoice(s), ${SEV_LABEL[d.severity]}`}>
              <div className="relative flex h-[150px] w-full flex-col items-stretch justify-end">
                <span className={cn('mb-1.5 self-center rounded-full px-2 py-0.5 text-[11px] font-medium tnum', hi ? 'bg-forest text-lime' : 'text-ink-300')}>{d.count}</span>
                <div
                  data-bar
                  className="w-full rounded-[12px]"
                  style={{
                    height: `${Math.max(10, (d.count / max) * 100)}%`,
                    background: hi ? `repeating-linear-gradient(135deg, rgb(19 44 36 / 0.18) 0 6px, transparent 6px 12px), ${SEV_FILL[d.severity]}` : SEV_FILL[d.severity],
                    opacity: hi ? 1 : 0.8,
                    boxShadow: hi ? '0 10px 24px -12px rgb(19 44 36 / 0.55)' : undefined,
                  }}
                />
              </div>
              <span className="font-mono text-[11px] text-ink-200">{d.code}</span>
              <span className="line-clamp-2 h-[28px] w-full text-center text-[10.5px] leading-tight text-ink-500">{d.title}</span>
            </div>
          )
        })}
      </div>
      {hidden.length > 0 && (
        <p className="mt-3 text-center text-[11.5px] text-ink-400" title={hidden.map((h) => `${h.code} ${h.title} ×${h.count}`).join(', ')}>
          +{hidden.length} more rule{hidden.length > 1 ? 's' : ''}: {hidden.map((h) => h.code).join(', ')}
        </p>
      )}
      <div className="mt-4 flex justify-center gap-4 text-[11px] text-ink-500">
        {(['BLOCK', 'HOLD', 'WARN'] as const).map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-[3px]" style={{ background: SEV_FILL[k] }} />{k === 'BLOCK' ? 'Rejected' : k === 'HOLD' ? 'Held for review' : 'Note'}</span>
        ))}
      </div>
    </div>
  )
}

/** Placeholder in the shape of the real dashboard, so nothing jumps when the numbers arrive. */
function DashboardSkeleton() {
  return (
    <Loading label="Loading the dashboard" className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        <div className="glass p-7">
          <Skeleton className="mx-auto h-4 w-48" />
          <Skeleton className="mx-auto mt-4 h-14 w-72 max-w-full" />
          <Skeleton className="mx-auto mt-4 h-3 w-64 max-w-full" />
          <div className="mt-7 grid grid-cols-4 gap-2">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-24 rounded-[16px]" />)}</div>
        </div>
        <div className="glass p-7">
          <Skeleton className="h-5 w-36" />
          <Skeleton className="mt-4 h-12 w-40" />
          <Skeleton className="mt-6 h-10 w-full rounded-full" />
          <div className="mt-8 grid grid-cols-3 gap-3">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-10" />)}</div>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_1.35fr]">
        <div className="glass flex items-center gap-8 p-7">
          <Skeleton className="size-44 shrink-0 rounded-full" />
          <div className="flex-1 space-y-4">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-9 w-28" />)}</div>
        </div>
        <div className="glass p-7">
          <Skeleton className="h-5 w-44" />
          <div className="mt-8 flex h-[150px] items-end gap-3">
            {[70, 45, 90, 55, 35, 60].map((h, i) => <Skeleton key={i} className="flex-1 rounded-[12px]" style={{ height: `${h}%` }} />)}
          </div>
        </div>
      </div>
    </Loading>
  )
}

export function DashboardPage() {
  const nav = useNavigate()
  const qc = useQueryClient()
  const [q, setQ] = useState('')
  const [decision, setDecision] = useState<Decision | ''>('')
  const root = useRef<HTMLDivElement>(null)
  const recent = useRef<HTMLElement>(null)
  // poll quickly while something is processing, so a finished run's row and totals update within ~1.5 s
  const { data: stats } = useQuery({ queryKey: ['stats'], queryFn: api.stats, refetchInterval: (q) => (q.state.data?.running ? 1500 : 5000) })
  const { data: runs } = useQuery({
    queryKey: ['runs', q, decision],
    // filter by where each invoice stands now, the same rule as the tile counts (lists every submission of it)
    queryFn: () => api.runs({ q, outcome: decision, page_size: 100 }),
    refetchInterval: (q) => (stats?.running || q.state.data?.items.some((r) => r.status === 'queued' || r.status === 'running') ? 1500 : 5000),
    placeholderData: keepPreviousData,
  })

  useGSAP(() => {
    if (prefersReducedMotion() || !stats) return
    gsap.fromTo('[data-kpi]', { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.5, stagger: 0.06, ease: 'power3.out', clearProps: 'opacity,transform' })
    gsap.from('[data-bar]', { scaleY: 0, transformOrigin: 'bottom', duration: 0.3, stagger: 0.05, ease: 'power2.out', delay: 0.2 })
    // the touchless bar fills segment by segment, left to right
    gsap.from('[data-touchless] [role=meter] > span', { opacity: 0, duration: 0.2, stagger: 0.015, ease: 'power2.out', delay: 0.25, clearProps: 'opacity' })
  }, { scope: root, dependencies: [!!stats] })

  // staggering: list rows cascade in once, on first load
  useGSAP(() => {
    if (prefersReducedMotion() || !runs?.items.length) return
    gsap.fromTo('[data-row]', { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.35, stagger: 0.035, ease: 'power3.out', clearProps: 'opacity,transform' })
  }, { scope: root, dependencies: [!!runs] })

  const counts: Record<Decision, number> = {
    APPROVED: stats?.approved ?? 0,
    APPROVED_WITH_NOTE: stats?.approved_with_note ?? 0,
    NEEDS_REVIEW: stats?.needs_review ?? 0,
    REJECTED: stats?.rejected ?? 0,
  }
  // counts, percentages and money all follow one rule: each invoice (PDF) once, at its current status
  const total = stats?.total_documents ?? 0

  return (
    <div ref={root}>
      <PageHeader
        eyebrow="Dashboard"
        title="Financial"
        muted="overview"
        subtitle="Every invoice, its outcome and its value."
        onDark
      />

      {!stats ? <DashboardSkeleton /> : (<>
      <div className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
        {/* forest feature card: the one number that matters most, in lime */}
        <div data-kpi className="forest-surface forest-card on-forest relative overflow-hidden p-7">
          <p className="text-center text-[14px] text-white/75">Value approved</p>
          <p className="mt-3 text-center font-display text-[48px] font-medium leading-none tracking-tight text-lime sm:text-[70px]">
            <CountUp value={Number(stats?.value_auto_approved ?? 0)} format={(n) => inr(n.toFixed(2))} />
          </p>
          <p className="mt-4 text-center text-[13px] text-white/75">
            <Tip
              className="rounded-full px-1"
              text={<>{Number(stats?.value_reviewer_approved ?? 0) > 0 && <>{inr(stats?.value_reviewer_approved)} approved by a reviewer. </>}{inr(stats?.value_held ?? '0')} on hold. {inr(stats?.value_blocked ?? '0')} stopped.</>}
            >
              paid automatically
            </Tip>
          </p>
          <div className="mt-7 grid grid-cols-4 gap-2">
            {DECISIONS.map((d) => {
              const Icon = TILE_ICON[d]
              return (
                <button
                  key={d}
                  onClick={() => {
                    setDecision(decision === d ? '' : d)
                    if (decision !== d && recent.current) scrollToElement(recent.current) // the tile opens its filtered list
                  }}
                  aria-pressed={decision === d}
                  className={cn('forest-tile lift flex flex-col items-center gap-1.5 px-2 py-4 transition-colors hover:bg-white/10', decision === d && 'bg-lime/15 ring-1 ring-lime/60')}
                >
                  <Icon className="size-4 text-lime" />
                  <span className="font-display text-[24px] font-medium leading-none text-white tnum"><CountUp value={counts[d]} /></span>
                  <span className="text-[12px] text-white/75">{DECISION_META[d].short}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* spending-overview style card */}
        <div data-kpi data-touchless className="glass flex flex-col p-7">
          <p className="text-[18px] font-normal">Touchless rate</p>
          <p className="mt-3 font-display text-[56px] font-medium leading-none tracking-tight">
            <CountUp value={stats?.touchless_rate ?? 0} format={(n) => `${n.toFixed(1)}`} /><span className="text-ink-500">%</span>
          </p>
          <p className="mt-1.5 text-[13px] text-ink-500">no human touch</p>
          <SegMeter value={(stats?.touchless_rate ?? 0) / 100} segments={34} height={40} className="mt-5" label="Touchless rate" />
          <div className="mt-auto grid grid-cols-3 gap-3 border-t border-ink-700 pt-5">
            {[
              ['processed', <CountUp key="p" value={stats?.total_documents ?? 0} />],
              ['awaiting review', <CountUp key="a" value={stats?.pending_review ?? 0} />],
              ['average time', <CountUp key="t" value={stats?.avg_duration_ms ?? 0} format={(n) => ms(Math.round(n))} />],
            ].map(([k, v]) => (
              <div key={k as string}>
                <p className="font-display text-[24px] font-medium tnum">{v}</p>
                <p className="mt-0.5 text-[12px] text-ink-500">{k}</p>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-[1fr_1.35fr]">
        <div data-kpi className="glass p-7">
          <p className="text-[18px] font-normal">Decision mix</p>
          <div className="mt-5 flex items-center gap-8">
            <SegGauge parts={DECISIONS.map((d) => ({ key: d, value: counts[d], color: DECISION_META[d].color }))} size={190}>
              <div>
                <p className="font-display text-[36px] font-medium leading-none tnum"><CountUp value={total} /></p>
                <p className="mt-1 text-[12px] text-ink-500">invoices</p>
              </div>
            </SegGauge>
            <ul className="flex-1 space-y-4">
              {DECISIONS.map((d) => (
                <li key={d}>
                  <div className="flex items-center gap-2 text-[13px] text-ink-300">
                    <span className="size-3 rounded-[4px]" style={{ background: DECISION_META[d].color }} />
                    {DECISION_META[d].label}
                  </div>
                  <p className="mt-0.5 font-display text-[24px] font-medium tnum"><CountUp value={total ? Math.round((counts[d] / total) * 100) : 0} /><span className="text-ink-500">%</span></p>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div data-kpi className="glass p-7">
          <div className="flex items-baseline justify-between">
            <p className="text-[18px] font-normal">What flagged invoices</p>
            <span className="text-[12px] text-ink-500">by rule</span>
          </div>
          <div className="mt-6">
            {stats?.top_rules.length ? <RuleBars data={stats.top_rules} /> : <p className="grid h-[210px] place-items-center text-sm text-ink-500">No flagged runs yet.</p>}
          </div>
        </div>
      </div>

      </>)}

      <section ref={recent} className="mt-10 scroll-mt-24">
        <div data-scroll-reveal className="on-forest mb-5 flex flex-wrap items-end justify-between gap-4">
          <h2 className="text-[36px] font-medium tracking-tight text-white">Recent <span className="font-serif font-normal italic tracking-normal text-lime">runs</span></h2>
          <div className="flex flex-wrap items-center gap-2">
            <PillGroup
              value={decision}
              onChange={setDecision}
              options={[{ value: '' as Decision | '', label: 'All' }, ...DECISIONS.map((d) => ({ value: d as Decision | '', label: DECISION_META[d].short }))]}
            />
            <label className="relative">
              <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-ink-500" />
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Search runs"
                className="h-10 w-64 rounded-full bg-white pl-11 pr-4 text-[13px] ring-1 ring-ink-700 placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-pine/50"
              />
            </label>
          </div>
        </div>
        <div className="space-y-2">
          {!runs && (
            <Loading label="Loading runs" className="space-y-2">
              {Array.from({ length: 5 }, (_, i) => (
                <div key={i} className="flex items-center gap-4 rounded-[18px] bg-white px-4 py-3 ring-1 ring-ink-700">
                  <Skeleton className="size-11 shrink-0 rounded-full" />
                  <span className="flex-1"><Skeleton className="h-4 w-56" /><Skeleton className="mt-2 h-3 w-40" /></span>
                  <Skeleton className="hidden h-3 w-24 md:block" />
                  <span className="flex flex-col items-end gap-2"><Skeleton className="h-4 w-24" /><Skeleton className="h-5 w-20 rounded-full" /></span>
                </div>
              ))}
            </Loading>
          )}
          {runs?.items.map((r) => (
            <button
              key={r.id}
              data-row
              onClick={() => nav(`/runs/${r.id}`)}
              // Doherty threshold: start loading the run while the pointer is still on its way
              onPointerEnter={() => qc.prefetchQuery({ queryKey: ['run', r.id], queryFn: () => api.run(r.id), staleTime: 10_000 })}
              className="grid w-full grid-cols-[48px_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-4 rounded-[18px] bg-white px-4 py-3 text-left ring-1 ring-ink-700 transition-colors hover:bg-ink-800"
            >
              <span className="grid size-11 place-items-center rounded-full bg-lime-soft text-[13px] font-medium text-forest">{initials(r.vendor_name)}</span>
              <span className="min-w-0">
                <span className="block truncate text-[15px] font-medium">{r.vendor_name ?? r.file_name}</span>
                <span className="block truncate text-[12px] text-ink-500">
                  {r.invoice_no ?? '–'} · #{r.id}{r.scenario_id ? ` · ${r.scenario_id}` : ''} · {timeAgo(r.started_at)}
                </span>
              </span>
              <span className="hidden md:block"><TrustMeter level={r.trust_level} /></span>
              <span className="hidden text-[12.5px] text-ink-400 md:block">{r.invoice_status ? STATUS_LABEL[r.invoice_status] ?? r.invoice_status : r.status}</span>
              <span className="flex flex-col items-end gap-1">
                <span className="text-[15px] font-medium tnum">{inr(r.total)}</span>
                <DecisionBadge decision={r.decision} />
              </span>
            </button>
          ))}
          {runs && runs.items.length === 0 && (
            <p className="rounded-[22px] bg-ink-850 py-14 text-center text-sm text-ink-500">
              {q || decision ? <>No runs match {q ? <>“{q}”</> : null}{q && decision ? ' with ' : ''}{decision ? DECISION_META[decision].label.toLowerCase() : ''}. <button className="font-medium text-pine-deep hover:text-forest" onClick={() => { setQ(''); setDecision('') }}>Clear filters</button></> : 'No runs yet. Process an invoice from the Process page.'}
            </p>
          )}
        </div>
      </section>
    </div>
  )
}
