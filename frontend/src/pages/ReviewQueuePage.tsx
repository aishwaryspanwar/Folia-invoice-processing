import { useGSAP } from '@gsap/react'
import { useQuery } from '@tanstack/react-query'
import gsap from 'gsap'
import { ArrowRight, CheckCircle2, ShieldAlert } from 'lucide-react'
import { useRef } from 'react'
import { Link } from 'react-router-dom'
import { SeverityPill, TrustMeter } from '@/components/DecisionBadge'
import { PageHeader } from '@/components/Layout'
import { ReviewDialog } from '@/components/ReviewDialog'
import { Button, buttonVariants } from '@/components/ui/button'
import { api } from '@/lib/api'
import { addMoney, inr, timeAgo } from '@/lib/format'
import { cn, prefersReducedMotion } from '@/lib/utils'

gsap.registerPlugin(useGSAP)

export function ReviewQueuePage() {
  const { data = [], isLoading } = useQuery({ queryKey: ['queue'], queryFn: api.queue, refetchInterval: 5000 })
  const list = useRef<HTMLDivElement>(null)
  const total = addMoney(...data.map((d) => d.total))

  // staggered entrance once, when the queue first arrives. fromTo + clearProps: a refetch mid-animation can
  // never freeze a card half-faded (a re-run gsap.from would capture the faded state as its end point).
  const loaded = data.length > 0
  useGSAP(() => {
    if (prefersReducedMotion() || !loaded) return
    gsap.fromTo('[data-item]', { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.4, stagger: 0.05, ease: 'power3.out', clearProps: 'opacity,transform' })
  }, { scope: list, dependencies: [loaded] })

  // after a decision the card leaves; put keyboard focus on the next card instead of the top of the page
  const focusNext = () => requestAnimationFrame(() => {
    const next = list.current?.querySelector<HTMLElement>('[data-item] [data-approve]')
    if (next) next.focus()
    else list.current?.focus()
  })

  return (
    <div>
      <PageHeader
        eyebrow="Review"
        title="Review"
        muted="queue"
        subtitle="Invoices the system would not pay on its own. Sorted by risk (fraud flags first), then value. Every action needs a reason and lands in the audit trail."
        actions={data.length > 0 && <div className="text-right text-[12.5px] text-ink-400"><span className="text-lg font-semibold text-ink-100 tnum">{data.length}</span> waiting · <span className="tnum">{inr(total)}</span></div>}
      />
      {!isLoading && data.length === 0 && (
        <div className="glass grid place-items-center gap-2 py-20 text-center">
          <CheckCircle2 className="size-8 text-ok" />
          <p className="font-medium">Queue is clear</p>
          <p className="text-sm text-ink-500">Nothing needs a human right now.</p>
        </div>
      )}
      <div ref={list} tabIndex={-1} className="space-y-3 focus:outline-none">
        {data.map((item) => (
          <div key={item.invoice_id} data-item className={cn('glass p-5', item.fraud_flag && 'border-bad/30')}>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  {item.fraud_flag && (
                    <span className="inline-flex items-center gap-1 rounded-md bg-bad/15 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-bad">
                      <ShieldAlert className="size-3" /> Fraud risk
                    </span>
                  )}
                  <h3 className="text-[16px] font-semibold tracking-tight">{item.vendor_name ?? 'Unknown vendor'}</h3>
                  <span className="font-mono text-[12px] text-ink-400">{item.invoice_no}</span>
                </div>
                <p className="mt-1 text-[12.5px] text-ink-400">
                  {item.po_number ? `Against ${item.po_number}` : 'No PO matched'} · received {timeAgo(item.created_at)} · risk score <span className="tnum">{item.risk_score}</span>
                </p>
              </div>
              <div className="flex items-center gap-5">
                <TrustMeter level={item.trust_level as 'high' | 'medium' | 'low' | null} />
                <p className="text-xl font-semibold tnum">{inr(item.total)}</p>
              </div>
            </div>
            <ul className="mt-4 space-y-2">
              {item.reasons.filter((r) => r.severity !== 'WARN').map((r) => (
                <li key={r.code} className="flex gap-2.5 text-[13px]">
                  <SeverityPill severity={r.severity} className="mt-0.5 shrink-0 self-start" />
                  <span className="text-ink-200"><b className="font-semibold">{r.title}.</b> <span className="text-ink-300">{r.message}</span></span>
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-ink-700 pt-4">
              <p className="max-w-3xl text-[12.5px] text-ink-300"><span className="font-medium text-pine-deep">Next:</span> {item.next_action}</p>
              <div className="flex gap-2">
                {item.run_id && (
                  <Link to={`/runs/${item.run_id}`} className={buttonVariants({ variant: 'ghost', size: 'sm' })}>Open run <ArrowRight className="!size-3.5" /></Link>
                )}
                <ReviewDialog invoiceId={item.invoice_id} action="reject" onDone={focusNext} trigger={<Button variant="danger" size="sm">Reject</Button>} />
                <ReviewDialog invoiceId={item.invoice_id} action="approve" onDone={focusNext} trigger={<Button data-approve variant="success" size="sm">Approve</Button>} />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
