import { useGSAP } from '@gsap/react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import gsap from 'gsap'
import { CheckCircle2, Loader2, Play, RotateCcw, XCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { DecisionBadge } from '@/components/DecisionBadge'
import { PageHeader } from '@/components/Layout'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog'
import { api } from '@/lib/api'
import { ms } from '@/lib/format'
import type { Decision, SuiteRow } from '@/lib/types'
import { burst, EASE, shake } from '@/lib/motion'
import { cn, prefersReducedMotion } from '@/lib/utils'

gsap.registerPlugin(useGSAP)

function Row({ r }: { r: SuiteRow }) {
  const ref = useRef<HTMLTableRowElement>(null)
  useGSAP(() => {
    if (prefersReducedMotion() || r.status !== 'done') return
    gsap.fromTo(ref.current, { backgroundColor: r.passed ? 'rgba(52,211,153,0.14)' : 'rgba(248,113,113,0.16)' }, { backgroundColor: 'rgba(0,0,0,0)', duration: 1.1, ease: 'power2.out' })
    gsap.fromTo(ref.current!.querySelector('[data-mark]'), { scale: 0 }, { scale: 1, duration: 0.45, ease: 'back.out(2.5)' })
  }, { dependencies: [r.status], scope: ref })
  return (
    <tr ref={ref} data-row className="border-b border-white/[0.04]">
      <td className="px-4 py-3 font-mono text-[12px] text-ink-400">{r.id}</td>
      <td className="px-4 py-3">
        <p className="font-medium">{r.title}</p>
        {r.summary && <p className="mt-0.5 line-clamp-1 max-w-xl text-[12px] text-ink-500">{r.summary}</p>}
      </td>
      <td className="px-4 py-3"><DecisionBadge decision={r.expected} /></td>
      <td className="px-4 py-3">
        {r.status === 'pending' && <span className="text-[12px] text-ink-500">Queued</span>}
        {r.status === 'running' && <span className="inline-flex items-center gap-1.5 text-[12px] text-accent"><Loader2 className="size-3.5 animate-spin" />Running</span>}
        {r.status === 'done' && <DecisionBadge decision={r.actual as Decision} />}
      </td>
      <td className="px-4 py-3 text-[12px] text-ink-400 tnum">{r.status === 'done' ? ms(r.duration_ms) : ''}</td>
      <td className="px-4 py-3">
        {r.status === 'done' && (
          <span data-mark className="inline-flex">
            {r.passed ? <CheckCircle2 className="size-5 text-ok" /> : <XCircle className="size-5 text-bad" />}
          </span>
        )}
      </td>
      <td className="px-4 py-3 text-right">
        {r.run_id && <Link to={`/runs/${r.run_id}`} className="text-[12px] text-ink-400 hover:text-accent">View run →</Link>}
      </td>
    </tr>
  )
}

export function SuitePage() {
  const qc = useQueryClient()
  const [suiteId, setSuiteId] = useState<string | null>(null)
  const { data: latest } = useQuery({ queryKey: ['suite-latest'], queryFn: api.latestSuite, enabled: !suiteId })
  useEffect(() => {
    if (!suiteId && latest?.id) setSuiteId(latest.id)
  }, [latest, suiteId])
  const { data: suite } = useQuery({
    queryKey: ['suite', suiteId],
    queryFn: () => api.suite(suiteId!),
    enabled: !!suiteId,
    refetchInterval: (q) => (q.state.data?.status === 'completed' ? false : 400),
  })
  const score = useRef<HTMLSpanElement>(null)
  const wasRunning = useRef(false)
  useEffect(() => {
    if (suite && suite.status !== 'completed') wasRunning.current = true
    if (suite?.status === 'completed') {
      qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'suite' })
      // peak-end rule: the end of the suite is what people remember — make a clean run feel like one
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
    onSuccess: ({ suite_id }) => setSuiteId(suite_id),
    onError: (e: Error) => toast.error('Could not start suite', { description: e.message }),
  })
  const [confirm, setConfirm] = useState(false)
  const reset = useMutation({
    mutationFn: api.resetDemo,
    onSuccess: () => {
      toast.success('Demo data reset', { description: 'Vendors, POs and history restored; runs cleared.' })
      setConfirm(false)
      qc.invalidateQueries()
    },
    onError: (e: Error) => toast.error('Reset failed', { description: e.message }),
  })

  const running = suite && suite.status !== 'completed'
  const done = suite?.rows.filter((r) => r.status === 'done').length ?? 0
  const allPassed = suite?.status === 'completed' && suite.passed === suite.rows.length

  return (
    <div>
      <PageHeader
        title="Scenario"
        muted="suite"
        subtitle="Resets the demo data, then runs all nine demo invoices S1 → S9 through the real pipeline in order and compares each decision with the expected one. The same check runs in CI as a pytest."
        actions={
          <>
            <Dialog open={confirm} onOpenChange={setConfirm}>
              <DialogTrigger asChild>
                <Button variant="ghost" disabled={!!running}><RotateCcw /> Reset demo data</Button>
              </DialogTrigger>
              <DialogContent title="Reset demo data?" description="Clears every run, review and invoice from this demo and restores the seeded vendors, POs and invoice history. Cached extractions are kept.">
                <div className="flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setConfirm(false)}>Cancel</Button>
                  <Button variant="danger" onClick={() => reset.mutate()} disabled={reset.isPending}>{reset.isPending ? 'Resetting…' : 'Reset everything'}</Button>
                </div>
              </DialogContent>
            </Dialog>
            <Button variant="primary" onClick={() => start.mutate()} disabled={!!running || start.isPending}>
              {running ? <Loader2 className="animate-spin" /> : <Play />} {running ? 'Running…' : 'Run all scenarios'}
            </Button>
          </>
        }
      />

      {suite ? (
        <div className="glass overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
            <div className="flex items-center gap-3">
              <span ref={score} className={cn('inline-block text-[44px] font-light tnum', allPassed ? 'text-ok' : suite.status === 'completed' ? 'text-bad' : 'text-ink-100')}>
                {suite.passed ?? 0}/{suite.rows.length}
              </span>
              <span className="text-[13px] text-ink-400">{suite.status === 'completed' ? (allPassed ? 'all scenarios match expected decisions' : 'scenarios match') : `running ${done}/${suite.rows.length}…`}</span>
            </div>
            <span className="text-[12px] text-ink-500">extractor: {suite.extractor}</span>
          </div>
          <table className="w-full text-[13px]">
            <thead>
              <tr className="border-b border-white/[0.06] text-left text-[11px] uppercase tracking-wider text-ink-500">
                {['#', 'Scenario', 'Expected', 'Actual', 'Time', '', ''].map((h, i) => <th key={i} className="px-4 py-2 font-medium">{h}</th>)}
              </tr>
            </thead>
            <tbody>{suite.rows.map((r) => <Row key={r.id} r={r} />)}</tbody>
          </table>
        </div>
      ) : (
        <div className="glass grid place-items-center gap-3 py-20 text-center">
          <Play className="size-8 text-accent" />
          <p className="font-medium">Run the nine scenarios end to end</p>
          <p className="max-w-md text-sm text-ink-500">Takes a few seconds. Uses the same pipeline as uploads — only the inter-stage pause is shortened.</p>
        </div>
      )}
    </div>
  )
}
