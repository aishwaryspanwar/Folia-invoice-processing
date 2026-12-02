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
  // a true minus sign joined to the amount (U+2060), so the sign can never wrap onto its own line
  return `${neg ? '\u2212\u2060' : ''}₹${grouped}${opts.decimals === false ? '' : '.' + frac}`
}

/* Exact money arithmetic for display. The API sends amounts as decimal strings; adding them as JS numbers
   would bring binary rounding back in, so work in whole paise (BigInt) and turn the result back into a string. */
function toPaise(value: string | null | undefined): bigint {
  if (!value) return 0n
  const neg = value.trim().startsWith('-')
  const [ip, fp = ''] = value.trim().replace('-', '').split('.')
  const paise = BigInt(ip || '0') * 100n + BigInt((fp + '00').slice(0, 2))
  return neg ? -paise : paise
}

function fromPaise(p: bigint): string {
  const neg = p < 0n
  const abs = neg ? -p : p
  return `${neg ? '-' : ''}${abs / 100n}.${(abs % 100n).toString().padStart(2, '0')}`
}

/** a + b + … for decimal-string amounts, exactly */
export function addMoney(...values: (string | null | undefined)[]): string {
  return fromPaise(values.reduce((acc, v) => acc + toPaise(v), 0n))
}

/** a − b for decimal-string amounts, exactly */
export function subMoney(a: string | null | undefined, b: string | null | undefined): string {
  return fromPaise(toPaise(a) - toPaise(b))
}

/** Fills for charts, meters and the 3D scene (not text: text uses the darker status tokens). */
export const FILL = { ok: '#397b68', okLight: '#9fde82', note: '#e2b33c', review: '#ee8a2f', bad: '#dc4b57', track: '#e4e9e3' }

export const DECISION_META: Record<Decision, { label: string; short: string; color: string; text: string; bg: string; ring: string }> = {
  APPROVED: { label: 'Approved', short: 'Approved', color: FILL.ok, text: 'text-ok', bg: 'bg-ok/10', ring: 'ring-ok/30' },
  APPROVED_WITH_NOTE: { label: 'Approved with note', short: 'With note', color: FILL.note, text: 'text-note', bg: 'bg-note/10', ring: 'ring-note/30' },
  NEEDS_REVIEW: { label: 'Needs review', short: 'Review', color: FILL.review, text: 'text-review', bg: 'bg-review/10', ring: 'ring-review/30' },
  REJECTED: { label: 'Rejected', short: 'Rejected', color: FILL.bad, text: 'text-bad', bg: 'bg-bad/10', ring: 'ring-bad/30' },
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
  superseded: 'Replaced by a retry',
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
