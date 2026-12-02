import { AlertTriangle, CheckCircle2, CircleSlash, MessageSquareWarning } from 'lucide-react'
import { DECISION_META, FILL, SEVERITY_META } from '@/lib/format'
import type { Decision, Severity } from '@/lib/types'
import { cn } from '@/lib/utils'
import { SegMeter } from './Meters'

const ICON = {
  APPROVED: CheckCircle2,
  APPROVED_WITH_NOTE: MessageSquareWarning,
  NEEDS_REVIEW: AlertTriangle,
  REJECTED: CircleSlash,
}

export function DecisionBadge({ decision, size = 'sm', className }: { decision: Decision | null | undefined; size?: 'sm' | 'lg'; className?: string }) {
  if (!decision) {
    return <span className={cn('inline-flex items-center rounded-full bg-ink-800 px-2.5 py-0.5 text-xs text-ink-400 ring-1 ring-ink-700', className)}>Processing</span>
  }
  const m = DECISION_META[decision]
  const Icon = ICON[decision]
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full font-semibold ring-1 ring-inset',
        m.bg, m.text, m.ring,
        size === 'lg' ? 'px-4 py-1.5 text-sm' : 'px-2.5 py-0.5 text-[11.5px]',
        className,
      )}
    >
      <Icon className={size === 'lg' ? 'size-4' : 'size-3.5'} />
      {m.label}
    </span>
  )
}

export function SeverityPill({ severity, className }: { severity: Severity; className?: string }) {
  const m = SEVERITY_META[severity]
  return (
    <span className={cn('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[10.5px] font-semibold uppercase tracking-wider', m.bg, m.text, className)}>
      <span className={cn('size-1.5 rounded-full', m.dot)} />
      {m.label}
    </span>
  )
}

export function TrustMeter({ level }: { level: 'high' | 'medium' | 'low' | null | undefined }) {
  const v = level === 'high' ? 1 : level === 'medium' ? 0.6 : level === 'low' ? 0.25 : 0
  const color = level === 'high' ? undefined : level === 'medium' ? FILL.note : FILL.bad
  return (
    <div className="flex items-center gap-2.5" title="Extraction trust — derived from arithmetic, grounding and GSTIN checks, never from model confidence">
      <SegMeter value={v} segments={10} height={14} color={color} className="w-[72px]" label="Extraction trust" />
      <span className="text-xs font-medium capitalize text-ink-300">{level ?? '—'}</span>
    </div>
  )
}
