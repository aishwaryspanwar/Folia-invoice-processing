import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowRight, ChevronDown, Link2, Loader2, RotateCw, ShieldAlert, UserCheck } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useMemo, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { DECISION_META, inr, SEVERITY_META, STATUS_LABEL, timeAgo } from '@/lib/format'
import type { Decision, RuleResult, RunDetail, Severity } from '@/lib/types'
import { burst, DUR, EASE, shake } from '@/lib/motion'
import { cn, prefersReducedMotion } from '@/lib/utils'
import { DecisionBadge, SeverityPill, TrustMeter } from './DecisionBadge'
import { ReviewDialog } from './ReviewDialog'

gsap.registerPlugin(useGSAP)

/** The reading failed (usually the AI service was busy): offer to read the same file again. The new run
    replaces this one's item in the review queue once it finishes. */
function RetryReading({ detail }: { detail: RunDetail }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const busy = !!detail.stages.extract?.payload?.busy
  const m = useMutation({
    mutationFn: () => api.retryRun(detail.run.id),
    onSuccess: ({ run_id }) => {
      for (const key of [['queue'], ['stats'], ['runs'], ['run', detail.run.id]]) qc.invalidateQueries({ queryKey: key })
      nav(`/runs/${run_id}`)
    },
    onError: (e: Error) => toast.error('Could not start a new reading', { description: e.message }),
  })
  return (
    <div data-reveal className="mt-4 rounded-[18px] bg-ink-800 p-4 ring-1 ring-ink-700">
      <p className="text-[13px] leading-relaxed text-ink-200">
        {busy
          ? 'The AI reading service was busy when this invoice arrived. Nothing is wrong with the file, so reading it again usually works.'
          : 'This file could not be read automatically. You can try once more before keying it in by hand.'}
      </p>
      <Button variant="primary" className="mt-3 h-12 w-full" onClick={() => m.mutate()} disabled={m.isPending}>
        {m.isPending ? <Loader2 className="animate-spin" /> : <RotateCw />} {m.isPending ? 'Starting…' : 'Try reading again'}
      </Button>
    </div>
  )
}

/** Von Restorff: the one reason that drove the decision is visually distinct from the rest. */
function RuleItem({ r, lead }: { r: RuleResult; lead?: boolean }) {
  return (
    <li className={cn('tile p-3.5', lead && 'bg-lime-soft/70 ring-1 ring-pine/40')}>
      {lead && <p className="mb-2 text-[11px] font-semibold uppercase tracking-[0.12em] text-pine-deep">Main reason</p>}
      <div className="flex items-center gap-2">
        <SeverityPill severity={r.severity} />
        <span className="font-mono text-[11px] text-ink-500">{r.code}</span>
        <span className="text-[13px] font-semibold text-ink-100">{r.title}</span>
      </div>
      <p className="mt-1.5 text-[12.5px] leading-relaxed text-ink-300">{r.message}</p>
    </li>
  )
}

export function DecisionCard({ detail, pendingLabel }: { detail: RunDetail | undefined; pendingLabel: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const [showPassed, setShowPassed] = useState(false)
  const decision = detail?.run.decision as Decision | null | undefined
  const ready = !!detail && detail.run.status === 'completed' && !!decision

  const { issues, passed } = useMemo(() => {
    const rules = detail?.rules ?? []
    const issues = rules
      .filter((r) => ['BLOCK', 'HOLD', 'WARN'].includes(r.severity))
      .sort((a, b) => SEVERITY_META[b.severity].rank - SEVERITY_META[a.severity].rank)
    const passed = rules.filter((r) => ['PASS', 'INFO'].includes(r.severity))
    return { issues, passed }
  }, [detail?.rules])

  /*
   * The decision stamp is the peak moment of every run (peak-end rule), so it gets the full treatment:
   *  anticipation  — the stamp lifts and leans back before it lands
   *  arcs          — x eases out while y eases in, so it travels on a curve, not a straight line
   *  squash        — it flattens on impact …
   *  follow-through— … then springs back and settles past its resting angle
   *  exaggeration  — a rejection shakes the whole card
   *  secondary     — a colour wash spreads behind it; approvals throw a spark burst
   *  staggering    — the explanation then arrives line by line
   */
  useGSAP(() => {
    if (!ready || !ref.current || prefersReducedMotion()) return
    const stamp = ref.current.querySelector<HTMLElement>('[data-stamp]')
    if (!stamp) return
    const tl = gsap.timeline()
    tl.set(stamp, { opacity: 0, x: -26, y: -34, scale: 1.5, rotate: -14, transformOrigin: '50% 60%' })
      .to(stamp, { opacity: 1, scale: 1.62, y: -42, rotate: -18, duration: DUR.short, ease: EASE.out }) // anticipation
      .to(stamp, { x: 0, duration: DUR.short + 0.05, ease: 'power1.out' }, '>')                   // arc: x
      .to(stamp, { y: 0, scale: 1, rotate: -3, duration: DUR.short + 0.05, ease: EASE.slam }, '<')  // arc: y
      .to(stamp, { scaleX: 1.14, scaleY: 0.84, duration: 0.07, ease: 'power1.out' })               // squash
      .to(stamp, { scaleX: 1, scaleY: 1, rotate: 0, duration: 0.7, ease: EASE.settle })            // follow-through
      .fromTo('[data-glow]', { opacity: 0.95, scale: 0.7 }, { opacity: 0, scale: 1.25, duration: 1.1, ease: EASE.out }, 0.55)
      .fromTo('[data-reveal]', { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: DUR.medium, stagger: 0.07, ease: EASE.out }, 0.7)
    if (decision === 'REJECTED') tl.add(() => shake(ref.current!, 9), 0.58)
    if (decision === 'APPROVED') tl.add(() => burst(stamp, { color: '#397b68' }), 0.6)
    if (decision === 'APPROVED_WITH_NOTE') tl.add(() => burst(stamp, { color: '#e2b33c', count: 10, spread: 80 }), 0.6)
  }, { dependencies: [ready, decision], scope: ref })

  if (!ready) {
    return (
      <div className="glass flex flex-col items-center justify-center gap-3 p-8 text-center">
        <div className="size-10 animate-spin rounded-full border-2 border-ink-700 border-t-pine" />
        <p className="text-sm font-medium text-ink-200">Awaiting decision</p>
        <p className="text-xs text-ink-500">{pendingLabel}</p>
      </div>
    )
  }

  const meta = DECISION_META[decision!]
  const inv = detail!.invoice
  const status = inv?.status
  const canReview = status === 'needs_review'
  const canOverride = status === 'rejected'
  const fraud = issues.some((i) => i.evidence?.fraud_flag)
  // the issue the summary leads with — matches the backend's priority ranking
  const lead = issues.find((i) => detail!.run.summary?.includes(i.message)) ?? issues[0]
  const grouped = (['BLOCK', 'HOLD', 'WARN'] as Severity[]).map((s) => [s, issues.filter((i) => i.severity === s)] as const).filter(([, l]) => l.length)

  return (
    <div ref={ref} className="glass relative overflow-hidden">
      {/* the outcome in colour at a glance: lime→pine approved, amber note, orange review, red rejected */}
      <div aria-hidden className="h-1.5" style={{ background: decision === 'APPROVED' ? 'linear-gradient(90deg, #b2ed97, #397b68)' : meta.color }} />
      <div data-glow className="pointer-events-none absolute inset-0 opacity-0" style={{ background: `radial-gradient(400px 200px at 50% 0%, ${meta.color}55, transparent 70%)` }} />
      <div className="relative p-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="label">Decision</p>
            <div data-stamp className="mt-2 inline-block origin-left">
              <DecisionBadge decision={decision} size="lg" />
            </div>
          </div>
          <div className="text-right">
            <p className="label">Invoice total</p>
            <p className="mt-1 font-display text-[32px] font-medium tracking-tight tnum">{inr(detail!.run.total)}</p>
          </div>
        </div>

        {fraud && (
          <div data-reveal className="mt-4 flex items-center gap-2 rounded-xl border border-bad/30 bg-bad/10 px-3 py-2 text-[12.5px] font-medium text-bad">
            <ShieldAlert className="size-4" /> Fraud-risk flag: payment details differ from the vendor master
          </div>
        )}

        <p data-reveal className="mt-4 text-[14px] leading-relaxed text-ink-100">{detail!.run.summary}</p>

        <div data-reveal className="mt-4 grid grid-cols-2 gap-3">
          <div className="tile p-3.5">
            <p className="label mb-2">Extraction trust</p>
            <TrustMeter level={detail!.run.trust_level} />
          </div>
          <div className="tile p-3.5">
            <p className="label mb-1.5">Status now</p>
            <p className="text-[13px] font-medium">{STATUS_LABEL[status ?? ''] ?? status ?? '—'}</p>
          </div>
        </div>

        <div data-reveal className="mt-3 rounded-[18px] bg-lime-soft p-4 ring-1 ring-pine/20">
          <p className="label mb-1 flex items-center gap-1.5 !text-pine-deep"><ArrowRight className="size-3" /> Next action</p>
          <p className="text-[13px] leading-relaxed text-ink-100">{detail!.run.next_action}</p>
        </div>

        {detail!.run.retry_of && (
          <p data-reveal className="mt-3 flex items-center gap-1.5 text-[12px] text-ink-500">
            <Link2 className="size-3.5" /> A new reading of <Link to={`/runs/${detail!.run.retry_of}`} className="font-medium text-pine-deep hover:text-forest">run #{detail!.run.retry_of}</Link>, whose reading failed.
          </p>
        )}

        {detail!.can_retry && <RetryReading detail={detail!} />}

        {/* Hick's law: two clear choices; the rare override is demoted to a quiet link.
            Fitts's law: the two choices are large, full-width targets right under the reason. */}
        {canReview && inv && (
          <div data-reveal className="mt-4">
            <div className="grid grid-cols-2 gap-2">
              <ReviewDialog invoiceId={inv.id} action="approve" trigger={<Button variant="success" className="h-12">Approve</Button>} />
              <ReviewDialog invoiceId={inv.id} action="reject" trigger={<Button variant="danger" className="h-12">Reject</Button>} />
            </div>
            <ReviewDialog invoiceId={inv.id} action="override" trigger={<button className="mt-2 w-full text-center text-[12px] text-ink-500 hover:text-note">Override policy instead…</button>} />
          </div>
        )}
        {canOverride && inv && (
          <div data-reveal className="mt-4">
            <ReviewDialog invoiceId={inv.id} action="override" trigger={<Button variant="warn" className="h-12 w-full">Override decision…</Button>} />
          </div>
        )}

        {detail!.reviews.length > 0 && (
          <div data-reveal className="mt-4 space-y-2">
            {detail!.reviews.map((r) => (
              <div key={r.ts} className="flex gap-2.5 rounded-xl bg-ink-800 p-3 text-[12.5px]">
                <UserCheck className="mt-0.5 size-4 shrink-0 text-pine" />
                <div>
                  <p className="text-ink-100"><b className="capitalize">{r.action}</b> by {r.reviewer} · <span className="text-ink-400">{timeAgo(r.ts)}</span></p>
                  <p className="mt-0.5 text-ink-300">“{r.reason}”</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="relative border-t border-ink-700 p-5">
        {grouped.length === 0 ? (
          <p data-reveal className="text-[13px] text-ink-300">No issues found.</p>
        ) : (
          <div className="space-y-4">
            {grouped.map(([sev, list]) => (
              <div key={sev} data-reveal>
                <p className={cn('label mb-2', SEVERITY_META[sev].text)}>{sev === 'BLOCK' ? 'Blocking' : sev === 'HOLD' ? 'Needs a human' : 'Worth knowing'} · {list.length}</p>
                <ul className="space-y-2">{[...list].sort((a, b) => Number(b === lead) - Number(a === lead)).map((r) => <RuleItem key={r.code} r={r} lead={grouped.length > 0 && issues.length > 1 && r === lead} />)}</ul>
              </div>
            ))}
          </div>
        )}
        <button
          data-reveal
          onClick={() => setShowPassed((s) => !s)}
          className="mt-4 flex w-full items-center justify-between rounded-lg px-1 py-1 text-[12.5px] text-ink-400 hover:text-ink-200"
        >
          <span><span className="text-ok">✓</span> {passed.length} checks passed or not applicable</span>
          <ChevronDown className={cn('size-4 transition-transform', showPassed && 'rotate-180')} />
        </button>
        {showPassed && (
          <ul className="mt-2 space-y-1.5">
            {passed.map((r) => (
              <li key={r.code} className="flex gap-2 text-[12px]">
                <SeverityPill severity={r.severity} className="shrink-0" />
                <span className="font-mono text-ink-500">{r.code}</span>
                <span className="text-ink-300">{r.message}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
