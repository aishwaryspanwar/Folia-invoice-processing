import type { Decision, Severity } from './types'

/** ₹1,00,000.00 — Indian grouping, computed on the decimal string (no float rounding). */
export function inr(value: string | number | null | undefined, opts: { decimals?: boolean } = {}): string {
  if (value === null || value === undefined || value === '') return '—'
  const s = typeof value === 'number' ? value.toFixed(2) : value
  const neg = s.trim().startsWith('-')
  const [ip, fp = ''] = s.replace('-', '').split('.')
  const frac = (fp + '00').slice(0, 2)
  let grouped = ip
  if (ip.length > 3) {
    const head = ip.slice(0, -3)
    const tail = ip.slice(-3)
    grouped = head.replace(/\B(?=(\d{2})+(?!\d))/g, ',') + ',' + tail
  }
  return `${neg ? '-' : ''}₹${grouped}${opts.decimals === false ? '' : '.' + frac}`
}

/** Compact ₹ for KPI tiles: ₹4.2L, ₹1.3Cr */
export function inrCompact(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—'
  const n = typeof value === 'number' ? value : Number(value)
  if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(2)}Cr`
  if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(2)}L`
  return inr(value, { decimals: false })
}

export const DECISION_META: Record<Decision, { label: string; short: string; color: string; text: string; bg: string; ring: string }> = {
  APPROVED: { label: 'Approved', short: 'Approved', color: '#2ed47a', text: 'text-ok', bg: 'bg-ok/10', ring: 'ring-ok/30' },
  APPROVED_WITH_NOTE: { label: 'Approved with note', short: 'With note', color: '#fbbf24', text: 'text-note', bg: 'bg-note/10', ring: 'ring-note/30' },
  NEEDS_REVIEW: { label: 'Needs review', short: 'Review', color: '#fb923c', text: 'text-review', bg: 'bg-review/10', ring: 'ring-review/30' },
  REJECTED: { label: 'Rejected', short: 'Rejected', color: '#ff4d5e', text: 'text-bad', bg: 'bg-bad/10', ring: 'ring-bad/30' },
}

export const SEVERITY_META: Record<Severity, { label: string; text: string; bg: string; dot: string; rank: number }> = {
  BLOCK: { label: 'Block', text: 'text-bad', bg: 'bg-bad/10', dot: 'bg-bad', rank: 4 },
  HOLD: { label: 'Hold', text: 'text-review', bg: 'bg-review/10', dot: 'bg-review', rank: 3 },
  WARN: { label: 'Note', text: 'text-note', bg: 'bg-note/10', dot: 'bg-note', rank: 2 },
  INFO: { label: 'Info', text: 'text-info', bg: 'bg-info/10', dot: 'bg-info', rank: 1 },
  PASS: { label: 'Pass', text: 'text-ok', bg: 'bg-ok/10', dot: 'bg-ok', rank: 0 },
}

export const STATUS_LABEL: Record<string, string> = {
  approved: 'Approved',
  approved_with_note: 'Approved (note)',
  needs_review: 'Awaiting review',
  rejected: 'Rejected',
  paid: 'Paid',
  pending: 'Pending',
}

export function timeAgo(iso: string | null | undefined): string {
  if (!iso) return '—'
  const t = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : iso + 'Z').getTime()
  const s = Math.max(0, Math.round((Date.now() - t) / 1000))
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)}m ago`
  if (s < 86400) return `${Math.round(s / 3600)}h ago`
  return `${Math.round(s / 86400)}d ago`
}

export function clock(iso: string): string {
  const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : iso + 'Z')
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) +
    '.' + String(d.getMilliseconds()).padStart(3, '0')
}

export function ms(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—'
  return n < 1000 ? `${n} ms` : `${(n / 1000).toFixed(1)} s`
}
