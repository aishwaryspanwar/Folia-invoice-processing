import { useGSAP } from '@gsap/react'
import { useQuery } from '@tanstack/react-query'
import gsap from 'gsap'
import { Link, useSearchParams } from 'react-router-dom'
import { useRef } from 'react'
import { PageHeader } from '@/components/Layout'
import { SegMeter } from '@/components/Meters'
import { PillGroup } from '@/components/ui/tabs'
import { api } from '@/lib/api'
import { inr, STATUS_LABEL } from '@/lib/format'
import type { PO } from '@/lib/types'
import { cn, prefersReducedMotion } from '@/lib/utils'

gsap.registerPlugin(useGSAP)

const STATUS_COLOR: Record<string, string> = {
  approved: 'text-ok', approved_with_note: 'text-note', needs_review: 'text-review', rejected: 'text-bad', paid: 'text-ok',
}

function POCard({ po }: { po: PO }) {
  const ref = useRef<HTMLDivElement>(null)
  const total = Number(po.total)
  const billed = Number(po.billed_amount)
  const pct = total ? Math.min(100, (billed / total) * 100) : 0
  const over = billed > total
  const overHard = over && po.over_tolerance
  const closed = po.status !== 'open'
  const fullyBilled = !closed && !over && Number(po.remaining) <= 0

  useGSAP(() => {
    if (prefersReducedMotion()) return
    gsap.fromTo('[role=meter] > span', { scaleY: 0.2, opacity: 0 }, { scaleY: 1, opacity: 1, duration: 0.5, stagger: 0.012, ease: 'power3.out', transformOrigin: 'bottom', clearProps: 'opacity,transform' })
  }, { scope: ref, dependencies: [po.billed_amount] })

  return (
    <div ref={ref} data-po className={cn('glass p-5', (closed || fullyBilled) && 'opacity-60')}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-[20px] font-normal tracking-tight">{po.po_number}</h3>
            {closed && <span className="rounded bg-ink-800 px-1.5 text-[10.5px] uppercase tracking-wider text-ink-400">{po.status}</span>}
            {fullyBilled && <span className="rounded bg-ink-800 px-1.5 text-[10.5px] uppercase tracking-wider text-ink-400">fully billed</span>}
            {overHard && <span className="rounded bg-bad/15 px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-bad">over-billed</span>}
            {over && !overHard && <span className="rounded bg-note/15 px-1.5 text-[10.5px] font-semibold uppercase tracking-wider text-note" title="Billed slightly over the PO, inside the policy tolerance">within tolerance</span>}
          </div>
          <p className="mt-0.5 text-[12.5px] text-ink-400">{po.vendor_name} · {po.description}</p>
        </div>
        <div className="text-right">
          <p className="label">Remaining</p>
          <p className={cn('mt-0.5 whitespace-nowrap font-display text-[26px] font-medium tracking-tight tnum', overHard ? 'text-bad' : over ? 'text-note' : Number(po.remaining) === 0 ? 'text-ink-400' : 'text-ink-100')}>{inr(po.remaining)}</p>
        </div>
      </div>
      <div className="mt-4">
        <SegMeter value={pct / 100} segments={30} height={30} color={overHard ? '#ff4d5e' : over ? '#fbbf24' : undefined} label="Billed of PO total" />
        <div className="mt-1.5 flex justify-between text-[11.5px] text-ink-400 tnum">
          <span>Billed {inr(po.billed_amount)}</span><span>of {inr(po.total)} · pre-tax</span>
        </div>
      </div>
      <div className="mt-4 space-y-1">
        {po.lines.map((l) => (
          <div key={l.id} className="flex items-center justify-between gap-3 text-[12px]">
            <span className="truncate text-ink-300">{l.description}</span>
            <span className="shrink-0 text-ink-400 tnum">{l.qty_billed}/{l.qty} {l.uom} @ {inr(l.unit_price)}</span>
          </div>
        ))}
      </div>
      {po.invoices.length > 0 && (
        <div className="mt-4 border-t border-ink-700 pt-3">
          <p className="label mb-2">Invoices against this PO · pre-tax</p>
          <ul className="space-y-1.5">
            {po.invoices.map((i) => {
              const row = (
                <>
                  <span className="font-mono text-ink-200">{i.invoice_no ?? '—'}</span>
                  <span className="flex items-center gap-3">
                    <span className="text-ink-300 tnum">{inr(i.subtotal)}</span>
                    <span className={cn('w-28 text-right font-medium', STATUS_COLOR[i.status])}>{STATUS_LABEL[i.status] ?? i.status}</span>
                  </span>
                </>
              )
              return (
                <li key={i.invoice_id} className="text-[12.5px]">
                  {i.run_id ? (
                    <Link to={`/runs/${i.run_id}`} className="flex items-center justify-between rounded-md px-1.5 py-0.5 hover:bg-ink-800">{row}</Link>
                  ) : (
                    <div className="flex items-center justify-between px-1.5 py-0.5" title="Seeded history">{row}</div>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}
    </div>
  )
}

export function LedgerPage() {
  const { data = [] } = useQuery({ queryKey: ['pos'], queryFn: api.pos, refetchInterval: 5000 })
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
        subtitle="Purchase orders with what's been billed and what's left. Only approved invoices consume balance — held and rejected ones never do."
        actions={
          <PillGroup value={filter} onChange={setFilter} options={[{ value: 'active', label: 'Open & over-billed' }, { value: 'all', label: 'All POs' }]} />
        }
      />
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {shown.map((po) => <POCard key={po.id} po={po} />)}
      </div>
    </div>
  )
}
