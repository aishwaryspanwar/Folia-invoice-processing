import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Lock } from 'lucide-react'
import { DecisionBadge, SeverityPill } from '@/components/DecisionBadge'
import { PageHeader } from '@/components/Layout'
import { Card, CardBody, CardHeader, CardTitle } from '@/components/ui/card'
import { api } from '@/lib/api'
import { inr } from '@/lib/format'
import type { Severity } from '@/lib/types'

function sevList(s: string): Severity[] {
  return s.split(/[\s/()]+/).filter((x): x is Severity => ['PASS', 'INFO', 'WARN', 'HOLD', 'BLOCK'].includes(x))
}

export function PolicyPage() {
  const { data } = useQuery({ queryKey: ['policy'], queryFn: api.policy })
  const p = data?.policy
  const tiles: [string, string, string][] = p ? [
    ['Unit price variance', `±${p.tolerance.price_pct}%`, 'per PO line; inside → pay with note, outside → hold'],
    ['Header over-billing', `${p.tolerance.total_pct}% or ${inr(p.tolerance.price_abs)}`, 'whichever is stricter'],
    ['Quantity', p.tolerance.qty_pct === '0.0' ? 'No over-billing' : `+${p.tolerance.qty_pct}%`, 'billed qty ≤ remaining on PO line'],
    ['Arithmetic slack', inr(p.arithmetic_tolerance_abs), 'rounding allowed in line sums & tax'],
    ['Duplicate — block', `≥ ${p.duplicates.fuzzy_block_score}`, `fuzzy similarity; hold at ≥ ${p.duplicates.fuzzy_hold_score}`],
    ['PO ambiguity margin', `${p.po_match.ambiguity_margin}`, `top-2 closer than this → human picks; min score ${p.po_match.min_candidate_score}`],
    ['Invoice age', `${p.dates.max_age_days} days`, `future-dated allowance ${p.dates.allow_future_days} days`],
    ['Buyer', `${p.company.name}`, `GSTIN ${p.company.gstin} · state ${p.company.state_code}`],
  ] : []

  return (
    <div>
      <PageHeader
        eyebrow="Policy"
        title="Policy"
        muted="as configuration"
        subtitle="Tolerances and thresholds are configuration, not code. They live in policy.yaml, load at startup and drive every rule below. Read-only here; finance owns the file."
        actions={<span className="inline-flex items-center gap-1.5 rounded-full bg-ink-800 px-3 py-1 text-[12px] text-ink-400"><Lock className="size-3" /> read-only</span>}
      />
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {tiles.map(([k, v, s]) => (
          <Card key={k} className="p-4">
            <p className="label">{k}</p>
            <p className="mt-2 truncate text-lg font-semibold tnum" title={v}>{v}</p>
            <p className="mt-1 text-[12px] text-ink-500">{s}</p>
          </Card>
        ))}
      </div>

      <div className="mt-5 grid gap-4 xl:grid-cols-[1.5fr_1fr]">
        <Card>
          <CardHeader><CardTitle>Rule catalogue</CardTitle><span className="text-[12px] text-ink-500">pure functions · unit-tested · named codes</span></CardHeader>
          <CardBody className="px-0">
            <table className="w-full text-[13px]">
              <tbody className="divide-y divide-white/[0.04]">
                {data?.rules.map((r) => (
                  <tr key={r.code}>
                    <td className="px-5 py-2.5 align-top font-mono text-[12px] text-ink-400">{r.code}</td>
                    <td className="px-2 py-2.5 align-top">
                      <p className="font-mono text-[12px] font-medium text-ink-100">{r.name}</p>
                      <p className="mt-0.5 text-[12.5px] text-ink-400">{r.description}</p>
                    </td>
                    <td className="px-5 py-2.5 text-right align-top">
                      <div className="flex flex-wrap justify-end gap-1">{sevList(r.severity).map((s) => <SeverityPill key={s} severity={s} />)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardBody>
        </Card>
        <div className="space-y-4">
          <Card>
            <CardHeader><CardTitle>How a decision is made</CardTitle></CardHeader>
            <CardBody className="space-y-2.5">
              <p className="text-[12.5px] text-ink-400">Every rule runs. The most severe result wins. The LLM never decides.</p>
              {data?.decision_map.map((d) => (
                <div key={d.severity} className="flex items-center justify-between rounded-lg bg-ink-800 px-3 py-2">
                  <span className="flex items-center gap-1.5 text-[12.5px] font-medium">Worst is {sevList(d.severity).map((s) => <SeverityPill key={s} severity={s} />)}</span>
                  <ArrowRight className="size-3.5 text-ink-500" />
                  <DecisionBadge decision={d.decision} />
                </div>
              ))}
            </CardBody>
          </Card>
          <Card>
            <CardHeader><CardTitle>policy.yaml</CardTitle></CardHeader>
            <CardBody>
              <pre className="scrollbar-thin max-h-[420px] overflow-auto rounded-xl bg-ink-800 ring-1 ring-ink-700 p-4 font-mono text-[11.5px] leading-relaxed text-ink-300">{data?.raw_yaml}</pre>
            </CardBody>
          </Card>
        </div>
      </div>
    </div>
  )
}
