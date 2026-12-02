/* eslint-disable @typescript-eslint/no-explicit-any -- stage payloads and rule evidence are free-form JSON whose shape differs per stage; they are read field by field where shown */
import { Check, Minus, X } from 'lucide-react'
import { inr, subMoney } from '@/lib/format'
import type { StageKey } from '@/lib/types'
import { cn } from '@/lib/utils'
import { SeverityPill } from './DecisionBadge'

function KV({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[12.5px]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-ink-400">{k}</dt>
          <dd className="min-w-0 truncate text-ink-100 tnum">{v ?? <span className="text-ink-500" title="Not found on the invoice">—</span>}</dd>
        </div>
      ))}
    </dl>
  )
}

function Table({ head, rows, align }: { head: string[]; rows: React.ReactNode[][]; align?: ('l' | 'r')[] }) {
  return (
    <div className="scrollbar-thin overflow-x-auto rounded-lg ring-1 ring-white/[0.06]">
      <table className="w-full text-[12px]">
        <thead className="bg-white/[0.03] text-ink-400">
          <tr>{head.map((h, i) => <th key={h} className={cn('px-2.5 py-1.5 font-medium', align?.[i] === 'r' ? 'text-right' : 'text-left')}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-white/[0.04]">
          {rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={cn('px-2.5 py-1.5 tnum', align?.[j] === 'r' ? 'text-right' : 'text-left')}>{c}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Tick({ ok }: { ok: boolean | null }) {
  if (ok === null) return <Minus className="size-3.5 text-ink-500" />
  return ok ? <Check className="size-3.5 text-ok" /> : <X className="size-3.5 text-bad" />
}

export function StagePayload({ stage, payload }: { stage: StageKey; payload: Record<string, any> }) {
  if (!payload || Object.keys(payload).length === 0) return null
  switch (stage) {
    case 'ingest':
      return (
        <KV rows={[
          ['Document', !payload.pages ? 'Could not be opened as a PDF' : payload.doc_kind === 'digital' ? 'Digital PDF (text layer present)' : 'Scanned image — no text layer'],
          ['Pages', payload.pages],
          ['Text characters', payload.text_chars],
          ['Size', `${Math.round(payload.size_bytes / 1024)} KB`],
          ['SHA-256', <span className="font-mono text-[11px]" title={payload.file_hash}>{payload.file_hash?.slice(0, 24)}…</span>],
        ]} />
      )
    case 'extract': {
      if (!payload.extraction) {
        // nothing could read the file: say so instead of a table of empty fields
        return (
          <p className="text-[12.5px] text-ink-400">
            {payload.busy
              ? 'No fields were extracted because the AI reading service was busy. The file itself is fine: use "Try reading again".'
              : 'No fields were extracted, so there is nothing to verify. A person needs to key this invoice in or ask the vendor for a clean PDF.'}
          </p>
        )
      }
      const x = payload.extraction
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5 text-[11.5px]">
            <span className="rounded-md bg-white/5 px-2 py-0.5 text-ink-300">read by: <b className="text-ink-100">{payload.extractor === 'fixture' ? 'saved reading' : payload.extractor}</b></span>
            <span className="rounded-md bg-white/5 px-2 py-0.5 text-ink-300">cache: <b className="text-ink-100">{payload.cache}</b></span>
            {(payload.attempts ?? []).filter((a: any) => !a.ok).map((a: any) => (
              <span key={a.extractor} className="rounded-md bg-bad/10 px-2 py-0.5 text-bad" title={a.error}>{a.extractor} failed → fell back</span>
            ))}
          </div>
          <KV rows={[
            ['Vendor', x.vendor_name], ['Vendor GSTIN', x.vendor_gstin], ['Invoice no.', x.invoice_number],
            ['Date', x.invoice_date], ['PO ref', x.po_reference ? `${x.po_reference} (${x.po_reference_source})` : null],
            ['Subtotal', x.subtotal], ['Total', x.total], ['Tax-inclusive', String(!!x.tax_inclusive)],
            ['Bank a/c', x.bank_account ? `${x.bank_account} · ${x.ifsc ?? ''}` : null],
          ]} />
          {x.line_items?.length > 0 && (
            <Table head={['Line', 'Qty', 'Rate', 'Amount']} align={['l', 'r', 'r', 'r']}
              rows={x.line_items.map((l: any) => [<span className="line-clamp-2 min-w-[140px]" title={l.description}>{l.description}</span>, l.qty, l.unit_price, l.amount])} />
          )}
          <p className="text-[11px] text-ink-500">Raw extraction is untrusted — it is verified in the next step.</p>
        </div>
      )
    }
    case 'verify':
      return (
        <ul className="space-y-1">
          {(payload.checks ?? []).map((c: any) => (
            <li key={c.name} className="flex items-start gap-2 text-[12px]">
              <span className="mt-0.5"><Tick ok={c.passed} /></span>
              <span className={cn(c.passed === false ? 'text-ink-100' : 'text-ink-300')}>
                <span className="mr-1.5 rounded bg-white/5 px-1 text-[10px] uppercase tracking-wider text-ink-400">{c.group}</span>
                {c.detail}
              </span>
            </li>
          ))}
        </ul>
      )
    case 'normalize':
      return (
        <div className="space-y-2">
          <KV rows={[
            ['Invoice key', <span className="font-mono">{payload.invoice_no} → {payload.invoice_no_norm}</span>],
            ['PO key', payload.po_reference ? <span className="font-mono">{payload.po_reference} → {payload.po_reference_norm}</span> : null],
            ['Pre-tax', inr(payload.subtotal)], ['Tax', inr(payload.tax_total)], ['Total', inr(payload.total)],
            ['Taxes', (payload.tax_lines ?? []).map((t: any) => `${t.type} ${t.rate ?? ''}%`).join(' + ') || '—'],
            ['Invoice date', payload.invoice_date],
          ]} />
          {(payload.notes ?? []).map((n: string) => <p key={n} className="rounded-md bg-info/10 px-2 py-1 text-[11.5px] text-info">{n}</p>)}
        </div>
      )
    case 'vendor': {
      const v = payload.vendor
      return v ? (
        <KV rows={[
          ['Vendor', v.name], ['Matched by', payload.method === 'gstin' ? 'GSTIN (exact)' : `Name only (${payload.score}%)`],
          ['GSTIN on master', v.gstin], ['Approved', v.approved ? 'Yes' : <span className="text-bad">No</span>],
          ['Bank on master', `${v.bank_account} · ${v.ifsc}`],
          ['Tolerance', v.tolerance_override_pct ? `${v.tolerance_override_pct}% (vendor override)` : 'Policy default'],
        ]} />
      ) : <p className="text-[12px] text-ink-300">{payload.detail}</p>
    }
    case 'po_match':
      return (
        <div className="space-y-2.5">
          <KV rows={[
            ['Match', <span className="font-semibold uppercase">{payload.match_type}</span>],
            ['PO', payload.po ? `${payload.po.po_number} · ${payload.po.description}` : '—'],
            ['PO total / remaining', payload.po ? `${inr(payload.po.total)} / ${inr(payload.po.remaining)}` : '—'],
          ]} />
          {payload.candidates?.length > 0 && (
            <div className="space-y-1.5">
              <p className="label">Candidate POs (amount .4 · lines .4 · date .2)</p>
              {payload.candidates.map((c: any) => (
                <div key={c.po_number} className="flex items-center gap-2 text-[12px]">
                  <span className="w-16 font-mono">{c.po_number}</span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white/5">
                    <div className="h-full rounded-full bg-accent" style={{ width: `${Math.round(c.score * 100)}%` }} />
                  </div>
                  <span className="w-10 text-right tnum">{c.score.toFixed(2)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )
    case 'reconcile': {
      if (!payload.performed) return <p className="text-[12px] text-ink-300">{payload.reason}</p>
      const h = payload.header
      const over = Number(h.over_by) > 0
      return (
        <div className="space-y-3">
          {payload.lines?.length > 0 && (
            <Table head={['Line', 'Invoice', 'PO', 'Var %', 'Qty / left']} align={['l', 'r', 'r', 'r', 'r']}
              rows={payload.lines.map((l: any) => [
                <span className="line-clamp-2 min-w-[140px]" title={l.description}>{l.description}</span>, inr(l.invoice_unit_price), inr(l.po_unit_price),
                <span className={cn(l.price_status === 'over' ? 'text-bad' : l.price_status === 'within' ? 'text-note' : 'text-ok')}>{Number(l.variance_pct) > 0 ? '+' : ''}{l.variance_pct}%</span>,
                <span className={cn(!l.qty_ok && 'text-bad')}>{l.qty} / {l.qty_remaining}</span>,
              ])} />
          )}
          <div className="grid grid-cols-3 gap-2 text-[12px]">
            {[['Invoice pre-tax', inr(h.invoice_pretax)], ['PO remaining', inr(h.remaining)], [over ? 'Over by' : 'Headroom', over ? inr(h.over_by) : inr(subMoney(h.remaining, h.invoice_pretax))]].map(([k, v], i) => (
              <div key={k} className={cn('rounded-lg bg-white/[0.03] p-2', i === 2 && over && !h.within_tolerance && 'bg-bad/10')}>
                <div className="text-ink-400">{k}</div><div className="mt-0.5 font-semibold tnum">{v}</div>
              </div>
            ))}
          </div>
          <p className="text-[11px] text-ink-500">Tolerance: {h.tolerance_basis} → {inr(h.tolerance_amount)} · price ±{payload.price_tolerance_pct}% ({payload.tolerance_source})</p>
        </div>
      )
    }
    case 'duplicates':
      return (
        <div className="space-y-2">
          <KV rows={[
            ['Result', payload.is_duplicate ? <span className="font-semibold text-bad">Duplicate · tier {payload.tier}</span> : <span className="text-ok">Not a duplicate</span>],
            ['Similarity', payload.score?.toFixed?.(2)],
            ['Closest prior', payload.match ? `${payload.match.invoice_no} (${payload.match.status}, ${inr(payload.match.total)})` : '—'],
            ['Compared against', `${payload.compared} invoices`],
          ]} />
          <p className="text-[11px] text-ink-500">Tier 1: identical file · Tier 2: same vendor + normalized number · Tier 3: fuzzy (amount, date, lines)</p>
        </div>
      )
    case 'rules': {
      const flagged = (payload.results ?? []).filter((r: any) => ['WARN', 'HOLD', 'BLOCK'].includes(r.severity))
      return (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {Object.entries(payload.counts ?? {}).filter(([, n]) => (n as number) > 0).map(([sev, n]) => (
              <span key={sev} className="inline-flex items-center gap-1.5"><SeverityPill severity={sev as any} /><span className="text-[12px] tnum">×{n as number}</span></span>
            ))}
          </div>
          {flagged.length > 0 && (
            <ul className="space-y-1.5">
              {flagged.map((r: any) => (
                <li key={r.code} className="flex items-center gap-2 text-[12.5px]">
                  <SeverityPill severity={r.severity} />
                  <span className="font-mono text-[11px] text-ink-400">{r.code}</span>
                  <span className="text-ink-200">{r.title}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )
    }
    case 'decide':
      return (
        <KV rows={[
          ['PO balance', payload.billing?.applied ? `${inr(payload.billing.remaining_before)} → ${inr(payload.billing.remaining_after)}` : payload.billing?.reason],
          ['Summary source', payload.summary_source === 'llm' ? 'LLM rephrasing of rule results' : 'Deterministic template'],
        ]} />
      )
    default:
      return null
  }
}
