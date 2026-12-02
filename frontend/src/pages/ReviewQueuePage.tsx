import { useQuery } from '@tanstack/react-query'
import gsap from 'gsap'
import { ArrowRight, CheckCircle2, ChevronDown, ShieldAlert } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { CountUp } from '@/components/CountUp'
import { SeverityPill, TrustMeter } from '@/components/DecisionBadge'
import { PageHeader } from '@/components/Layout'
import { Loading, Skeleton } from '@/components/ui/skeleton'
import { ReviewDialog } from '@/components/ReviewDialog'
import { Tip } from '@/components/Tip'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { addMoney, inr, timeAgo } from '@/lib/format'
import type { QueueItem } from '@/lib/types'
import { cn, prefersReducedMotion } from '@/lib/utils'

/** Risk as a word: fraud flags first, then holds and amount (the score the queue is sorted by). */
function RiskChip({ item }: { item: QueueItem }) {
  const tip = `Risk score ${item.risk_score}: fraud flags first, then the number of holds, then the amount.`
  if (item.fraud_flag) {
    return (
      <Tip text={tip} className="items-center gap-1 rounded-full bg-bad/12 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-bad">
        <ShieldAlert className="size-3" /> Fraud risk
      </Tip>
    )
  }
  const level = item.risk_score >= 40 ? 'High' : item.risk_score >= 20 ? 'Medium' : 'Low'
  const tone = level === 'High' ? 'bg-bad/10 text-bad' : level === 'Medium' ? 'bg-note/12 text-note' : 'bg-ink-800 text-ink-300'
  return <Tip text={tip} className={cn('rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider', tone)}>{level} risk</Tip>
}

function ReviewCard({ item, onDone }: { item: QueueItem; onDone: () => void }) {
  const card = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const panel = useId()
  const reason = item.short_reason ?? item.reasons[0]?.title ?? 'Needs a person to check'

  // after a decision the card folds away (height and fade, 250 ms) before it leaves the list
  const collapse = () => new Promise<void>((resolve) => {
    const el = card.current
    if (!el || prefersReducedMotion()) { resolve(); return }
    gsap.to(el, { height: 0, opacity: 0, paddingTop: 0, paddingBottom: 0, marginTop: 0, borderWidth: 0, duration: 0.25, ease: 'power2.out', onComplete: resolve })
  })

  return (
    <div ref={card} data-item className={cn('glass lift lift-soft overflow-hidden p-5 hover:shadow-[0_18px_40px_-28px_rgb(19_44_36/0.4)]', item.fraud_flag && 'border-bad/30')}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[16px] font-semibold tracking-tight">{item.vendor_name ?? 'Unknown vendor'}</h3>
            <RiskChip item={item} />
          </div>
          <p className="mt-1.5 text-[14px] text-ink-300">{reason}</p>
        </div>
        <p className="text-xl font-semibold tnum">{inr(item.total)}</p>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setOpen(!open)}
          aria-expanded={open}
          aria-controls={panel}
          className="group inline-flex h-11 items-center sm:h-10 gap-1.5 rounded-full px-1 text-[13px] font-medium text-pine-deep"
        >
          Details
          <ChevronDown className={cn('size-4 transition-transform duration-250 ease-out-cubic', open && 'rotate-180')} />
        </button>
        <div className="flex gap-2">
          <ReviewDialog
            invoiceId={item.invoice_id}
            action="reject"
            beforeRemove={collapse}
            onDone={onDone}
            trigger={<Button variant="danger" size="sm" className="hover:bg-bad/20 hover:ring-bad/30">Reject</Button>}
          />
          <ReviewDialog
            invoiceId={item.invoice_id}
            action="approve"
            beforeRemove={collapse}
            onDone={onDone}
            trigger={<Button data-approve variant="success" size="sm" className="hover:bg-pine hover:text-white hover:ring-pine">Approve</Button>}
          />
        </div>
      </div>

      {/* details: the full explanation, the numbers behind it and the suggested next step */}
      <div id={panel} className={cn('grid transition-[grid-template-rows,opacity] duration-250 ease-out-cubic', open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')} {...({ inert: open ? undefined : '' } as object)}>
        <div className="min-h-0 overflow-hidden">
          <div className="mt-3 space-y-4 border-t border-ink-700 pt-4">
            <dl className="flex flex-wrap gap-x-8 gap-y-2 text-[12.5px]">
              <div><dt className="text-ink-500">Invoice</dt><dd className="font-mono text-ink-200">{item.invoice_no ?? 'none'}</dd></div>
              <div><dt className="text-ink-500">PO</dt><dd className="text-ink-200">{item.po_number ?? 'No PO matched'}</dd></div>
              <div><dt className="text-ink-500">Received</dt><dd className="text-ink-200">{timeAgo(item.created_at)}</dd></div>
              <div><dt className="text-ink-500">Extraction trust</dt><dd className="mt-0.5"><TrustMeter level={item.trust_level as 'high' | 'medium' | 'low' | null} /></dd></div>
            </dl>
            <ul className="space-y-2">
              {item.reasons.map((r) => (
                <li key={r.code} className="flex gap-2.5 text-[13px]">
                  <SeverityPill severity={r.severity} className="mt-0.5 shrink-0 self-start" />
                  <span className="text-ink-200"><b className="font-semibold">{r.title}.</b> <span className="text-ink-300">{r.message}</span></span>
                </li>
              ))}
            </ul>
            {item.next_action && <p className="text-[13px] text-ink-300"><span className="font-medium text-pine-deep">Next:</span> {item.next_action}</p>}
            {item.run_id && (
              <Link to={`/runs/${item.run_id}`} className="link-grow inline-flex items-center gap-1 text-[13px] font-medium text-ink-300">
                Open run <ArrowRight className="link-arrow size-3.5" />
              </Link>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export function ReviewQueuePage() {
  const { data = [], isLoading } = useQuery({ queryKey: ['queue'], queryFn: api.queue, refetchInterval: 5000 })
  const list = useRef<HTMLDivElement>(null)
  const total = addMoney(...data.map((d) => d.total))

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
        subtitle="Invoices that need a person."
        label="Sorted by risk"
        actions={data.length > 0 && (
          <div className="text-right text-[12.5px] text-ink-400">
            <span className="text-lg font-semibold text-ink-100"><CountUp value={data.length} duration={0.3} /></span> waiting · <span className="tnum">{inr(total)}</span>
          </div>
        )}
      />
      {isLoading && (
        <Loading label="Loading the review queue" className="space-y-3">
          {Array.from({ length: 3 }, (_, i) => (
            <div key={i} className="glass p-5">
              <div className="flex items-start justify-between gap-4">
                <span><Skeleton className="h-5 w-64 max-w-full" /><Skeleton className="mt-2 h-4 w-48" /></span>
                <Skeleton className="h-7 w-32" />
              </div>
              <div className="mt-5 flex justify-between gap-2"><Skeleton className="h-9 w-20 rounded-full" /><Skeleton className="h-10 w-44 rounded-full" /></div>
            </div>
          ))}
        </Loading>
      )}
      {!isLoading && data.length === 0 && (
        <div className="glass grid place-items-center gap-2 py-20 text-center">
          <CheckCircle2 className="size-8 text-ok" />
          <p className="font-medium">Queue is clear</p>
          <p className="text-sm text-ink-500">Nothing needs a person right now.</p>
        </div>
      )}
      <div ref={list} tabIndex={-1} className="space-y-3 focus:outline-none">
        {data.map((item) => (
          <div key={item.invoice_id} data-scroll-reveal>
            <ReviewCard item={item} onDone={focusNext} />
          </div>
        ))}
      </div>
    </div>
  )
}
