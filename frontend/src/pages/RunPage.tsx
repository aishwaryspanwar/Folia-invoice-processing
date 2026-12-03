import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Clock, Cpu, FileText, History, Radio, SearchX } from 'lucide-react'
import { Suspense, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { AuditTimeline } from '@/components/AuditTimeline'
import { DecisionCard } from '@/components/DecisionCard'
import { SectionHeader } from '@/components/Meters'
import { PipelineStepper } from '@/components/PipelineStepper'
import { STAGES } from '@/components/stages'
import { ScannerVisual } from '@/components/ScannerVisual'
import { NumericTunnel } from '@/components/NumericTunnel'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { api, ApiError } from '@/lib/api'
import { DECISION_META, ms } from '@/lib/format'
import { lazyWithReload } from '@/lib/lazy'
import { useRunStream } from '@/lib/sse'
import type { Decision, StageKey } from '@/lib/types'
import type { ScanMode } from '@/three/ScannerScene'

const PdfPreview = lazyWithReload(() => import('@/components/PdfPreview'))

/** What the tunnel loader says, from the stage the pipeline is really on. */
function tunnelLabel(current: StageKey | null): string {
  switch (current) {
    case null: return 'Queued'
    case 'ingest':
    case 'extract': return 'Reading invoice'
    case 'verify':
    case 'normalize': return 'Checking numbers'
    case 'vendor':
    case 'po_match':
    case 'reconcile': return 'Matching PO'
    case 'duplicates': return 'Looking for duplicates'
    default: return 'Applying rules'
  }
}

function modeFor(current: StageKey | null, completed: boolean): ScanMode {
  if (completed) return 'decided'
  switch (current) {
    case 'ingest':
    case 'extract':
      return 'extracting'
    case 'verify':
    case 'normalize':
      return 'verifying'
    case null:
      return 'idle'
    default:
      return 'matching'
  }
}

export function RunPage() {
  const runId = Number(useParams().id)
  const navigate = useNavigate()
  const qc = useQueryClient()
  const validId = Number.isInteger(runId) && runId > 0
  const { data: detail, error } = useQuery({
    queryKey: ['run', runId],
    queryFn: () => api.run(runId),
    enabled: validId,
    retry: (n, e) => !(e instanceof ApiError && e.status === 404) && n < 2,
    // live while running; afterwards keep checking slowly while it awaits a person, so a decision made in
    // another tab or by a colleague shows here instead of leaving stale Approve/Reject buttons
    refetchInterval: (q) => {
      const d = q.state.data
      if (q.state.error) return false
      if (d?.run.status !== 'completed') return 1500
      return d.invoice?.status === 'needs_review' ? 4000 : false
    },
  })
  const notFound = !validId || (error instanceof ApiError && error.status === 404)
  const tabName = detail?.run.vendor_name ?? detail?.run.file_name
  useEffect(() => {
    document.title = notFound ? 'Run not found | Folia' : `${tabName ? `${tabName}, ` : ''}Run #${runId} | Folia`
  }, [notFound, tabName, runId])
  // only open the live stream once we know the run exists
  const stream = useRunStream(detail && !notFound ? runId : null)

  // the first snapshot tells us whether this is a live run or a replay of a finished one
  const [replay, setReplay] = useState<boolean | null>(null)
  useEffect(() => {
    if (detail && replay === null) setReplay(detail.run.status === 'completed')
  }, [detail, replay])

  // the tunnel loader runs only for a live run; when it completes it fades out into the results
  const live = replay === false
  const [tunnelGone, setTunnelGone] = useState(false)
  useEffect(() => {
    if (!stream.completed || !live) return
    const t = window.setTimeout(() => setTunnelGone(true), 500)
    return () => window.clearTimeout(t)
  }, [stream.completed, live])
  const showTunnel = live && !tunnelGone

  useEffect(() => {
    if (stream.completed) {
      // everything a finished run changes; ['runs'] prefixes every runs-list query (dashboard filters)
      for (const key of [['run', runId], ['stats'], ['queue'], ['pos'], ['runs'], ['runs-scenarios']]) {
        qc.invalidateQueries({ queryKey: key })
      }
    }
  }, [stream.completed, qc, runId])

  // the stream says the run was deleted: re-check, which turns into the "no longer exists" state
  useEffect(() => {
    if (stream.gone) qc.invalidateQueries({ queryKey: ['run', runId] })
  }, [stream.gone, qc, runId])

  if (notFound) {
    return (
      <div className="glass mx-auto mt-10 max-w-lg p-10 text-center">
        <SearchX className="mx-auto size-10 text-ink-500" strokeWidth={1.5} />
        <h1 className="mt-4 text-[30px] font-medium tracking-tight">{validId ? 'This run no longer exists' : 'There is no run at this address'}</h1>
        <p className="mt-2 text-[14px] text-ink-400">
          {validId
            ? <>Run #{runId} was cleared, most likely by “Reset demo data”, or the link is wrong.</>
            : <>Run links look like <span className="font-mono text-ink-300">/runs/12</span>. Check the link, or start from the dashboard.</>}
        </p>
        <div className="mt-6 flex justify-center gap-2">
          <Button variant="primary" onClick={() => navigate('/dashboard')}>Go to dashboard</Button>
          <Button variant="secondary" onClick={() => navigate('/')}>Process an invoice</Button>
        </div>
      </div>
    )
  }

  // the stream ends at run_completed; later events (a reviewer's decision) only arrive with the snapshot
  const auditEvents = detail && detail.events.length > stream.events.length ? detail.events : stream.events
  const decision = (stream.decision ?? detail?.run.decision) as Decision | null
  const mode = modeFor(stream.current, stream.completed)
  const currentLabel = stream.current ? `${STAGES.find((s) => s.key === stream.current)?.label ?? ''} in progress…` : 'Queued…'
  const run = detail?.run

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/dashboard'))}
            className="grid size-11 place-items-center rounded-full bg-white text-ink-300 ring-1 ring-ink-700 hover:text-forest"
            aria-label="Back"
            title="Back"
          >
            <ArrowLeft className="size-4" />
          </button>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-[30px] font-medium tracking-tight sm:text-[36px]">{run?.vendor_name ?? run?.file_name ?? `Run #${runId}`}</h1>
              {run?.scenario_id && <span className="rounded-md bg-ink-800 px-1.5 py-0.5 font-mono text-[11px] text-ink-300 ring-1 ring-ink-700">{run.scenario_id}</span>}
            </div>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-400">
              <span>Run #{runId}</span>
              {run?.invoice_no && <span className="inline-flex items-center gap-1"><FileText className="size-3" />{run.invoice_no}</span>}
              {run?.extractor_used && <span className="inline-flex items-center gap-1"><Cpu className="size-3" />{run.extractor_used === 'fixture' ? 'saved reading' : run.extractor_used === 'none' ? (detail?.stages.extract?.payload?.busy ? 'not read yet (AI service busy)' : 'could not be read') : `read by ${run.extractor_used}`}</span>}
              {run?.duration_ms != null && <span className="inline-flex items-center gap-1"><Clock className="size-3" />{ms(run.duration_ms)}</span>}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 text-[12px]">
          {stream.completed ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1 text-ink-300 ring-1 ring-ink-700">
              <History className="size-3.5" /> {replay ? 'Replayed from event log' : 'Completed'}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/10 px-3 py-1 font-medium text-accent">
              <Radio className="size-3.5" /> Live
            </span>
          )}
          {stream.error && !stream.completed && <span className="text-note">{stream.error}</span>}
        </div>
      </div>

      <Tabs defaultValue="run">
        <TabsList className="mb-5">
          <TabsTrigger value="run">Live run</TabsTrigger>
          <TabsTrigger value="audit">Audit timeline <span className="ml-1 text-ink-500 tnum">{auditEvents.length}</span></TabsTrigger>
        </TabsList>

        <TabsContent value="run" className="focus-visible:outline-none">
          <div className="grid gap-5 xl:grid-cols-[minmax(0,0.95fr)_minmax(0,1.15fr)_minmax(0,1.05fr)]">
            <section className="glass flex h-[calc(100vh-190px)] min-h-[520px] flex-col p-4 xl:sticky xl:top-20">
              <Suspense fallback={<Skeleton className="h-full rounded-xl" />}>
                {/* file_url carries the file's hash, so a cached PDF from another run can never be shown */}
                {detail ? <PdfPreview key={detail.file_url} url={detail.file_url} fileName={run?.file_name ?? 'invoice.pdf'} /> : <Skeleton className="h-full rounded-xl" />}
              </Suspense>
            </section>

            <section className="glass p-6">
              <SectionHeader index={2} title="Pipeline" right={<span className="text-[12px] text-ink-500">Click a step to see what happened</span>} />
              <PipelineStepper stream={stream} />
            </section>

            <section className="space-y-4">
              <div className="forest-surface forest-card on-forest relative h-[220px] overflow-hidden">
                <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-[radial-gradient(60%_80%_at_50%_100%,rgb(178_237_151/0.16),transparent_70%)]" />
                {showTunnel ? (
                  <NumericTunnel label={tunnelLabel(stream.current)} done={stream.completed} className="absolute inset-0" />
                ) : replay !== null && (
                  <>
                    <ScannerVisual mode={mode} decisionColor={decision ? DECISION_META[decision].color : undefined} className="absolute inset-0 animate-[fade-in_400ms_ease-out]" />
                    <div className="pointer-events-none absolute left-4 top-3 text-[11px] font-medium uppercase tracking-[0.12em] text-white/70">
                      {mode === 'decided' ? 'Decided' : 'Waiting'}
                    </div>
                  </>
                )}
              </div>
              <DecisionCard detail={stream.completed ? detail : undefined} pendingLabel={currentLabel} />
            </section>
          </div>
        </TabsContent>

        <TabsContent value="audit" className="focus-visible:outline-none">
          <div className="glass p-5">
            <p className="mb-4 text-[13px] text-ink-400">
              Every event is written to the <span className="font-mono text-ink-300">run_events</span> table as it happens. The live view,
              this audit trail and the dashboard are all read from it. Click a row to see its payload.
            </p>
            <AuditTimeline events={auditEvents} />
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
