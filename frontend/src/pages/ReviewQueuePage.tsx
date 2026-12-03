import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import gsap from 'gsap'
import { Check, CheckCircle2, ChevronDown, FileQuestion, RotateCw, ShieldAlert } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { CountUp } from '@/components/CountUp'
import { SeverityPill, TrustMeter } from '@/components/DecisionBadge'
import { PageHeader } from '@/components/Layout'
import { Loading, Skeleton } from '@/components/ui/skeleton'
import { ReviewDialog } from '@/components/ReviewDialog'
import { Tip } from '@/components/Tip'
import { ArrowFillButton } from '@/components/ArrowFillButton'
import { ScrambleLink } from '@/components/ScrambleLink'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { addMoney, inr, timeAgo } from '@/lib/format'
import type { QueueItem } from '@/lib/types'
import { cn, prefersReducedMotion } from '@/lib/utils'

/** Risk as a word: fraud flags first, then holds and amount (the score the queue is sorted by). */
function RiskChip({ item }: { item: QueueItem }) {
  if (item.unread) {
    return (
      <Tip text="The invoice could not be read, so there is no reliable risk level yet." className="items-center gap-1 rounded-full bg-note/15 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-note">
        <FileQuestion className="size-3" /> Unread
      </Tip>
    )
  }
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

/**
 * Information Drawer: the Details panel slides open to its measured height and its lines stagger in 40 ms apart;
 * the chevron turns 180 degrees. One drawer is open at a time (the page holds which), and Esc closes it.
 */
function useDrawer(open: boolean, drawer: React.RefObject<HTMLDivElement | null>) {
  const first = useRef(true)
  useLayoutEffect(() => {
    const el = drawer.current
    if (!el) return
    const instant = first.current || prefersReducedMotion()
    first.current = false
    gsap.killTweensOf(el)
    if (open) {
      el.hidden = false
      if (instant) { gsap.set(el, { height: 'auto' }); return }
      gsap.fromTo(el, { height: el.offsetHeight === 0 ? 0 : el.offsetHeight }, { height: 'auto', duration: 0.3, ease: 'power2.out' })
      gsap.fromTo(el.querySelectorAll('[data-line]'), { opacity: 0, y: 6 }, { opacity: 1, y: 0, duration: 0.25, stagger: 0.04, ease: 'power2.out', delay: 0.05 })
    } else {
      if (instant) { gsap.set(el, { height: 0 }); el.hidden = true; return }
      gsap.to(el, { height: 0, duration: 0.25, ease: 'power2.out', onComplete: () => { el.hidden = true } })
    }
  }, [open, drawer])
}

/** For an unread invoice: read the same file again; the new run replaces this item when it finishes. */
function RetryButton({ runId }: { runId: number }) {
  const nav = useNavigate()
  const qc = useQueryClient()
  const m = useMutation({
    mutationFn: () => api.retryRun(runId),
    onSuccess: ({ run_id }) => { qc.invalidateQueries({ queryKey: ['queue'] }); nav(`/runs/${run_id}`) },
    onError: (e: Error) => toast.error('Could not start a new reading', { description: e.message }),
  })
  return (
    <Button variant="secondary" size="sm" onClick={() => m.mutate()} disabled={m.isPending}>
      <RotateCw /> {m.isPending ? 'Starting' : 'Re-try reading'}
    </Button>
  )
}

function ReviewCard({ item, open, onToggle, onDone }: { item: QueueItem; open: boolean; onToggle: (open: boolean) => void; onDone: () => void }) {
  const card = useRef<HTMLDivElement>(null)
  const drawer = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const panel = useId()
  useDrawer(open, drawer)
  // Esc closes the open drawer and puts focus back on its button
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('[role="dialog"]')) return
      onToggle(false)
      toggle.current?.focus()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onToggle])
  const reason = item.short_reason ?? item.reasons[0]?.title ?? 'Needs a person to check'

  // after a decision the card folds away (height and fade, 250 ms) before it leaves the list
  const collapse = () => new Promise<void>((resolve) => {
    const el = card.current
    if (!el || prefersReducedMotion()) { resolve(); return }
    gsap.to(el, { height: 0, opacity: 0, paddingTop: 0, paddingBottom: 0, marginTop: 0, borderWidth: 0, duration: 0.25, ease: 'power2.out', onComplete: resolve })
  })

  return (
    <div ref={card} data-item data-invoice-id={item.invoice_id} className={cn('glass lift lift-soft overflow-hidden p-5 hover:shadow-[0_18px_40px_-28px_rgb(19_44_36/0.4)]', item.fraud_flag && 'border-bad/30')}>
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[16px] font-semibold tracking-tight">{item.vendor_name ?? 'Unknown vendor'}</h3>
            <RiskChip item={item} />
          </div>
          <p className="mt-1.5 text-[14px] text-ink-300">{reason}</p>
          {item.can_approve === false && (
            <p className="mt-1 text-[12.5px] text-note">This invoice could not be read, so it can't be approved. Re-try reading or reject it.</p>
          )}
        </div>
        <p className="text-xl font-semibold tnum">{inr(item.total)}</p>
      </div>

      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <button
          ref={toggle}
          type="button"
          onClick={() => onToggle(!open)}
          aria-expanded={open}
          aria-controls={panel}
          className="group inline-flex h-11 items-center sm:h-10 gap-1.5 rounded-full px-1 text-[13px] font-medium text-pine-deep"
        >
          Details
          <ChevronDown className={cn('size-4 transition-transform duration-300 ease-out-cubic', open && 'rotate-180')} />
        </button>
        <div className="flex gap-2">
          <ReviewDialog
            invoiceId={item.invoice_id}
            action="reject"
            beforeRemove={collapse}
            onDone={onDone}
            trigger={<Button variant="danger" size="sm" className="hover:bg-bad/20">Reject</Button>}
          />
          {item.can_approve === false ? (
            item.can_retry && item.run_id && <RetryButton runId={item.run_id} />
          ) : (
            <ReviewDialog
              invoiceId={item.invoice_id}
              action="approve"
              beforeRemove={collapse}
              onDone={onDone}
              trigger={<ArrowFillButton data-approve icon={<Check />} className="bg-ok/10 text-ok ring-1 ring-ok/20">Approve</ArrowFillButton>}
            />
          )}
        </div>
      </div>

      {/* details: the full explanation, the numbers behind it and the suggested next step */}
      <div ref={drawer} id={panel} hidden className="h-0 overflow-hidden">
        <div className="mt-3 space-y-4 border-t border-ink-700 pt-4">
          <dl data-line className="flex flex-wrap gap-x-8 gap-y-2 text-[12.5px]">
            <div><dt className="text-ink-500">Invoice</dt><dd className="font-mono text-ink-200">{item.invoice_no ?? 'none'}</dd></div>
            <div><dt className="text-ink-500">PO</dt><dd className="text-ink-200">{item.po_number ?? 'No PO matched'}</dd></div>
            <div><dt className="text-ink-500">Received</dt><dd className="text-ink-200">{timeAgo(item.created_at)}</dd></div>
            <div><dt className="text-ink-500">Extraction trust</dt><dd className="mt-0.5"><TrustMeter level={item.trust_level as 'high' | 'medium' | 'low' | null} /></dd></div>
          </dl>
          <ul className="space-y-2">
            {item.reasons.map((r) => (
              <li key={r.code} data-line className="flex gap-2.5 text-[13px]">
                <SeverityPill severity={r.severity} className="mt-0.5 shrink-0 self-start" />
                <span className="text-ink-200"><b className="font-semibold">{r.title}.</b> <span className="text-ink-300">{r.message}</span></span>
              </li>
            ))}
          </ul>
          {item.next_action && <p data-line className="text-[13px] text-ink-300"><span className="font-medium text-pine-deep">Next:</span> {item.next_action}</p>}
          {item.run_id && <p data-line><ScrambleLink to={`/runs/${item.run_id}`} label="Open run" arrow className="text-[13px] font-medium text-ink-300" /></p>}
        </div>
      </div>
    </div>
  )
}

export function ReviewQueuePage() {
  const { data = [], isLoading } = useQuery({ queryKey: ['queue'], queryFn: api.queue, refetchInterval: 5000 })
  const list = useRef<HTMLDivElement>(null)
  const [openId, setOpenId] = useState<number | null>(null) // only one drawer open at a time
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
        onDark
        actions={data.length > 0 && (
          <div className="text-right text-[12.5px] text-white/80">
            <span className="text-lg font-semibold text-white"><CountUp value={data.length} duration={0.3} /></span> waiting · <span className="tnum">{inr(total)}</span>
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
            <ReviewCard item={item} open={openId === item.invoice_id} onToggle={(o) => setOpenId(o ? item.invoice_id : null)} onDone={focusNext} />
          </div>
        ))}
      </div>
    </div>
  )
}
