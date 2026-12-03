import { useQuery } from '@tanstack/react-query'
import gsap from 'gsap'
import { Link, useSearchParams } from 'react-router-dom'
import { ChevronDown } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { PageHeader } from '@/components/Layout'
import { Loading, Skeleton } from '@/components/ui/skeleton'
import { SegMeter } from '@/components/Meters'
import { Tip } from '@/components/Tip'
import { PillGroup } from '@/components/ui/tabs'
import { api } from '@/lib/api'
import { inr, STATUS_LABEL } from '@/lib/format'
import type { PO } from '@/lib/types'
import { cn, prefersReducedMotion } from '@/lib/utils'

const STATUS_COLOR: Record<string, string> = {
  approved: 'text-ok', approved_with_note: 'text-note', needs_review: 'text-review', rejected: 'text-bad', paid: 'text-ok',
}

function POCard({ po }: { po: PO }) {
  const ref = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const panel = useId()
  const total = Number(po.total)
  const billed = Number(po.billed_amount)
  const pct = total ? Math.min(100, (billed / total) * 100) : 0
  const over = billed > total
  const overHard = over && po.over_tolerance
  const closed = po.status !== 'open'
  const fullyBilled = !closed && !over && Number(po.remaining) <= 0
  const count = [
    po.invoices.length && `${po.invoices.length} invoice${po.invoices.length === 1 ? '' : 's'}`,
    `${po.lines.length} line${po.lines.length === 1 ? '' : 's'}`,
  ].filter(Boolean).join(', ')

  // the bar's segments fill left to right the first time the card scrolls into view
  useEffect(() => {
    const el = ref.current
    if (!el || prefersReducedMotion()) return
    const segs = el.querySelectorAll('[role=meter] > span')
    gsap.set(segs, { opacity: 0 })
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return
      io.disconnect()
      gsap.to(segs, { opacity: 1, duration: 0.2, stagger: 0.012, ease: 'power2.out', clearProps: 'opacity' })
    }, { rootMargin: '0px 0px -10% 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [po.billed_amount])

  return (
    <div ref={ref} data-po className={cn('glass lift lift-soft p-5 hover:shadow-[0_18px_40px_-28px_rgb(19_44_36/0.4)]', (closed || fullyBilled) && 'opacity-60')}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[20px] font-normal tracking-tight">{po.po_number}</h3>
            {closed && <span className="rounded bg-ink-800 px-1.5 text-[10.5px] uppercase tracking-wider text-ink-400">{po.status}</span>}
            {fullyBilled && <span className="rounded bg-ink-800 px-1.5 text-[10.5px] uppercase tracking-wider text-ink-400">fully billed</span>}
            {overHard && <span className="rounded bg-bad/15 px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-bad">over-billed</span>}
            {over && !overHard && (
              <Tip text="Billed slightly over the PO, but inside the policy tolerance (rule R12), so it was allowed with a note." className="rounded bg-note/15 px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-note">
                within tolerance
              </Tip>
            )}
          </div>
          <p className="mt-0.5 truncate text-[13px] text-ink-400">{po.vendor_name}</p>
        </div>
        <div className="text-right">
          <p className="label">Remaining</p>
          <p className={cn('mt-0.5 whitespace-nowrap font-display text-[26px] font-medium tracking-tight tnum', overHard ? 'text-bad' : over ? 'text-note' : Number(po.remaining) === 0 ? 'text-ink-400' : 'text-ink-100')}>{inr(po.remaining)}</p>
        </div>
      </div>
      <div className="mt-4">
        <SegMeter value={pct / 100} segments={30} height={30} color={overHard ? '#ff4d5e' : over ? '#fbbf24' : undefined} label="Billed of PO total" />
        <p className="mt-1.5 text-[12px] text-ink-400 tnum">{inr(po.billed_amount)} of {inr(po.total)} billed</p>
      </div>

      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-controls={panel}
        className="mt-3 inline-flex h-11 items-center sm:h-10 gap-1.5 rounded-full px-1 text-[13px] font-medium text-pine-deep"
      >
        {count}
        <ChevronDown className={cn('size-4 transition-transform duration-250 ease-out-cubic', open && 'rotate-180')} />
      </button>
      <div id={panel} className={cn('grid transition-[grid-template-rows,opacity] duration-250 ease-out-cubic', open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0')} {...({ inert: open ? undefined : '' } as object)}>
        <div className="min-h-0 overflow-hidden">
          <div className="space-y-4 border-t border-ink-700 pt-3">
            {po.description && <p className="text-[12.5px] text-ink-400">{po.description}</p>}
            <div className="space-y-1">
              {po.lines.map((l) => (
                <div key={l.id} className="flex items-center justify-between gap-3 text-[12px]">
                  <span className="truncate text-ink-300">{l.description}</span>
                  <span className="shrink-0 text-ink-400 tnum">{l.qty_billed}/{l.qty} {l.uom} @ {inr(l.unit_price)}</span>
                </div>
              ))}
            </div>
            {po.invoices.length > 0 && (
              <ul className="space-y-1.5">
                {po.invoices.map((i) => {
                  const row = (
                    <>
                      <span className="font-mono text-ink-200">{i.invoice_no ?? 'none'}</span>
                      <span className="flex items-center gap-3">
                        <span className="text-ink-300 tnum">{inr(i.subtotal)}</span>
                        <span className={cn('w-28 text-right font-medium', STATUS_COLOR[i.status])}>{STATUS_LABEL[i.status] ?? i.status}</span>
                      </span>
                    </>
                  )
                  return (
                    <li key={i.invoice_id} className="text-[12.5px]">
                      {i.run_id ? (
                        <Link to={`/runs/${i.run_id}`} className="flex min-h-11 items-center justify-between rounded-md sm:min-h-10 px-1.5 py-0.5 transition-colors duration-200 hover:bg-ink-800">{row}</Link>
                      ) : (
                        <div className="flex items-center justify-between px-1.5 py-0.5" title="Seeded history">{row}</div>
                      )}
                    </li>
                  )
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

export function LedgerPage() {
  const { data = [], isLoading } = useQuery({ queryKey: ['pos'], queryFn: api.pos, refetchInterval: 5000 })
  // the filter lives in the URL, so Back/Forward and shared links keep it
  const [params, setParams] = useSearchParams()
  const filter: 'all' | 'active' = params.get('show') === 'all' ? 'all' : 'active'
  const setFilter = (v: 'all' | 'active') => setParams(v === 'all' ? { show: 'all' } : {}, { replace: true })
  // default view = what needs attention: POs that can still be billed, plus any billed past their total
  const needsLook = (p: PO) => (p.status === 'open' && Number(p.remaining) > 0) || Number(p.billed_amount) > Number(p.total)
  const shown = (filter === 'all' ? data : data.filter(needsLook))
    .slice().sort((a, b) => Number(Number(b.billed_amount) > Number(b.total)) - Number(Number(a.billed_amount) > Number(a.total)))
  return (
    <div>
      <PageHeader
        eyebrow="Ledger"
        title="PO"
        muted="ledger"
        subtitle="What is billed and what is left on each PO."
        onDark
        label={<Tip text="Only approved invoices use up a PO's balance. Held and rejected ones never do.">All amounts pre-tax</Tip>}
        actions={
          <PillGroup value={filter} onChange={setFilter} options={[{ value: 'active', label: 'Open & over-billed' }, { value: 'all', label: 'All POs' }]} />
        }
      />
      {isLoading && (
        <Loading label="Loading purchase orders" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="glass p-5">
              <div className="flex justify-between gap-3"><span><Skeleton className="h-6 w-24" /><Skeleton className="mt-2 h-3 w-44" /></span><Skeleton className="h-8 w-32" /></div>
              <Skeleton className="mt-5 h-[30px] rounded-full" />
              <Skeleton className="mt-4 h-3 w-full" />
              <Skeleton className="mt-2 h-3 w-2/3" />
            </div>
          ))}
        </Loading>
      )}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((po) => <div key={po.id} data-scroll-reveal><POCard po={po} /></div>)}
      </div>
    </div>
  )
}
