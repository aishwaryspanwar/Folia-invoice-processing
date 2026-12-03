import { useGSAP } from '@gsap/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import gsap from 'gsap'
import { AlertTriangle, CheckCircle2, Play, RotateCcw, XCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { DecisionBadge } from '@/components/DecisionBadge'
import { Ring } from '@/components/Ring'
import { SectionHeader } from '@/components/Meters'
import { Button } from '@/components/ui/button'
import { ArrowFillButton } from '@/components/ArrowFillButton'
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog'
import { api, ApiError } from '@/lib/api'
import { scrollToElement } from '@/lib/smoothScroll'
import { DECISION_META, ms } from '@/lib/format'
import type { Decision, SuiteRow } from '@/lib/types'
import { burst, EASE, shake } from '@/lib/motion'
import { cn, prefersReducedMotion } from '@/lib/utils'

gsap.registerPlugin(useGSAP)

/** Expected and actual in one cell: one badge when they agree, both (with a warning) when they don't. */
function Result({ r }: { r: SuiteRow }) {
  if (r.status === 'pending') return <span className="text-[12px] text-ink-500">Queued</span>
  if (r.status === 'running') return <span className="inline-flex items-center gap-1.5 text-[12px] text-pine-deep"><Ring className="size-3.5" />Running</span>
  if (r.passed) return <span className="inline-flex animate-[fade-in_250ms_ease-out]"><DecisionBadge decision={r.actual as Decision} /></span>
  return (
    <span className="inline-flex animate-[fade-in_250ms_ease-out] flex-wrap items-center gap-1.5" title={`Expected ${DECISION_META[r.expected].label}`}>
      <AlertTriangle className="size-4 text-bad" aria-label="Does not match" />
      <DecisionBadge decision={r.actual as Decision} />
      <span className="text-[11px] text-ink-500">expected</span>
      <DecisionBadge decision={r.expected} />
    </span>
  )
}

function Row({ r }: { r: SuiteRow }) {
  const ref = useRef<HTMLTableRowElement>(null)
  const nav = useNavigate()
  useGSAP(() => {
    if (prefersReducedMotion() || r.status !== 'done') return
    gsap.fromTo(ref.current!.querySelector('[data-mark]'), { scale: 0 }, { scale: 1, duration: 0.3, ease: 'back.out(2.5)' })
  }, { dependencies: [r.status], scope: ref })
  const reason = r.short_reason ?? r.summary
  // the whole row opens the run; the title is the real link for keyboard and screen reader users
  return (
    <tr
      ref={ref}
      data-row
      onClick={(e) => { if (r.run_id && !(e.target as HTMLElement).closest('a')) nav(`/runs/${r.run_id}`) }}
      className={cn('group border-b border-ink-700 transition-colors duration-200 ease-out-cubic', r.run_id && 'cursor-pointer hover:bg-forest/[0.03] focus-within:bg-forest/[0.03]')}
    >
      <td className="px-4 py-3 font-mono text-[12px] text-ink-400">{r.id}</td>
      <td className="px-4 py-3">
        {r.run_id ? <Link to={`/runs/${r.run_id}`} className="font-medium transition-colors duration-200 hover:text-pine-deep">{r.title}</Link> : <p className="font-medium">{r.title}</p>}
        {reason && (
          <p className="mt-0.5 line-clamp-1 max-w-xl text-[12px] text-ink-500 opacity-0 transition-opacity duration-200 ease-out-cubic group-hover:opacity-100 group-focus-within:opacity-100 [@media(hover:none)]:opacity-100" title={r.summary ?? undefined}>
            {reason}
          </p>
        )}
      </td>
      <td className="px-4 py-3"><Result r={r} /></td>
      <td className="px-4 py-3 text-[12px] text-ink-400 tnum">{r.status === 'done' ? ms(r.duration_ms) : ''}</td>
      <td className="px-4 py-3 text-right">
        {r.status === 'done' && (
          <span data-mark className="inline-flex">
            {r.passed ? <CheckCircle2 className="size-5 text-ok" aria-label="Matches" /> : <XCircle className="size-5 text-bad" aria-label="Does not match" />}
          </span>
        )}
      </td>
    </tr>
  )
}

/** Runs all nine demos S1 → S9 from a clean slate and scores each decision against the expected one. */
export function ScenarioCheck() {
  const qc = useQueryClient()
  const [suiteId, setSuiteId] = useState<string | null>(null)
  const { data: latest } = useQuery({ queryKey: ['suite-latest'], queryFn: api.latestSuite, enabled: !suiteId })
  useEffect(() => {
    if (!suiteId && latest?.id) setSuiteId(latest.id)
  }, [latest, suiteId])
  const { data: suite, error: suiteError } = useQuery({
    queryKey: ['suite', suiteId],
    queryFn: () => api.suite(suiteId!),
    enabled: !!suiteId,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
    refetchInterval: (q) => (q.state.error || q.state.data?.status === 'completed' ? false : 400),
  })
  // suite results live in server memory: after a server restart the id is gone. That is not an error,
  // just old results; say so and offer a new run.
  const [expired, setExpired] = useState(false)
  useEffect(() => {
    if (suiteError instanceof ApiError && suiteError.status === 404) {
      setExpired(true)
      setSuiteId(null)
      qc.setQueryData(['suite-latest'], null)
    }
  }, [suiteError, qc])
  // /#check (and the old /suite link) lands here, but only once everything above and inside this section has
  // loaded: scrolling earlier gets capped by a still-short page and then pushed down as content arrives
  const { hash } = useLocation()
  const section = useRef<HTMLElement>(null)
  const { isFetched: cardsLoaded } = useQuery({ queryKey: ['demo-invoices'], queryFn: api.demoInvoices })
  const ready = cardsLoaded && (suiteId ? !!suite : latest !== undefined)
  const scrolled = useRef(false)
  useEffect(() => {
    if (hash !== '#check' || !ready || scrolled.current) return
    scrolled.current = true
    requestAnimationFrame(() => { if (section.current) scrollToElement(section.current) })
  }, [hash, ready])

  const score = useRef<HTMLSpanElement>(null)
  const wasRunning = useRef(false)
  useEffect(() => {
    if (suite && suite.status !== 'completed') wasRunning.current = true
    if (suite?.status === 'completed') {
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'suite' })
      // peak-end rule: the end of the suite is what people remember, so make a clean run feel like one
      if (wasRunning.current && score.current && !prefersReducedMotion()) {
        wasRunning.current = false
        const allPass = suite.passed === suite.rows.length
        gsap.fromTo(score.current, { scale: 0.7 }, { scale: 1, duration: 0.8, ease: EASE.settle })
        if (allPass) burst(score.current, { color: '#2ed47a', count: 26, spread: 160 })
        else shake(score.current)
      }
    }
  }, [suite, qc])

  const start = useMutation({
    mutationFn: api.startSuite,
    onSuccess: ({ suite_id }) => { setExpired(false); setSuiteId(suite_id); toast.success('Running all nine scenarios', { description: 'From a clean slate, S1 to S9.' }) },
    onError: (e: Error) => toast.error('Could not start suite', { description: e.message }),
  })
  const [confirm, setConfirm] = useState(false)
  const [confirmRun, setConfirmRun] = useState(false)
  const reset = useMutation({
    mutationFn: api.resetDemo,
    onSuccess: () => {
      toast.success('Demo data reset', { description: 'Vendors, POs and history restored; runs cleared.' })
      setConfirm(false)
      // old suite results point at runs that no longer exist
      setSuiteId(null)
      qc.removeQueries({ queryKey: ['suite'] })
      qc.setQueryData(['suite-latest'], null)
      qc.invalidateQueries()
    },
    onError: (e: Error) => toast.error('Reset failed', { description: e.message }),
  })

  const running = suite && suite.status !== 'completed'
  const done = suite?.rows.filter((r) => r.status === 'done').length ?? 0
  const allPassed = suite?.status === 'completed' && suite.passed === suite.rows.length

  return (
    <section ref={section} id="check" className="scroll-mt-24">
      <SectionHeader
        index={2}
        title="Check all scenarios"
        right={
          <div className="flex gap-2">
            <Dialog open={confirm} onOpenChange={setConfirm}>
              <DialogTrigger asChild>
                <Button variant="ghost" size="sm" disabled={!!running}><RotateCcw /> Reset demo data</Button>
              </DialogTrigger>
              <DialogContent title="Reset demo data?" description="Clears every run, review and invoice from this demo and restores the seeded vendors, POs and invoice history. Cached extractions are kept.">
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
                  <Button variant="danger" onClick={() => reset.mutate()} disabled={reset.isPending}>{reset.isPending ? 'Resetting…' : 'Reset everything'}</Button>
                </div>
              </DialogContent>
            </Dialog>
            <Dialog open={confirmRun} onOpenChange={setConfirmRun}>
              <DialogTrigger asChild>
                <ArrowFillButton icon={running ? <Ring className="size-4" /> : <Play />} disabled={!!running || start.isPending} className="btn-lime text-forest">
                  {running ? 'Running' : 'Run all scenarios'}
                </ArrowFillButton>
              </DialogTrigger>
              <DialogContent title="Run all nine scenarios?" description="This starts from a clean slate: current runs, reviews and approvals are cleared first, then S1 → S9 run in order.">
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setConfirmRun(false)}>Cancel</Button>
                  <Button variant="primary" onClick={() => { setConfirmRun(false); start.mutate() }}>Reset & run all</Button>
                </div>
              </DialogContent>
            </Dialog>
          </div>
        }
      />
      <p className="mb-6 text-[15px] text-ink-400">Nine scenarios, scored against the expected decision.</p>

      {suite ? (
        <div className="glass overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink-700 px-5 py-4">
            <div className="flex items-center gap-3">
              <span ref={score} className={cn('inline-block font-display text-[48px] font-medium tracking-tight tnum', allPassed ? 'text-ok' : suite.status === 'completed' ? 'text-bad' : 'text-ink-100')}>
                {suite.passed ?? 0}/{suite.rows.length}
              </span>
              <span className="text-[13px] text-ink-400">{suite.status === 'completed' ? (allPassed ? 'all match' : 'match') : `running ${done}/${suite.rows.length}`}</span>
            </div>
            <span className="text-[12px] text-ink-500">Extractor: {suite.extractor}</span>
          </div>
          <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-[13px]">
            <thead>
              <tr className="border-b border-ink-700 text-left text-[11px] uppercase tracking-wider text-ink-500">
                {['#', 'Scenario', 'Result', 'Time'].map((h) => <th key={h} className="px-4 py-2 font-medium">{h}</th>)}
                <th className="px-4 py-2 text-right font-medium"><span className="sr-only">Matches expected</span></th>
              </tr>
            </thead>
            <tbody>{suite.rows.map((r) => <Row key={r.id} r={r} />)}</tbody>
          </table>
          </div>
        </div>
      ) : (
        <div className="glass flex items-center gap-4 px-6 py-5">
          <Play className="size-6 shrink-0 text-accent" />
          <p className="text-sm text-ink-400">
            {expired
              ? <><span className="font-medium text-ink-100">Those results expired</span> when the server restarted. Run again.</>
              : <><span className="font-medium text-ink-100">No check run yet.</span> Takes a few seconds.</>}
          </p>
        </div>
      )}
    </section>
  )
}
