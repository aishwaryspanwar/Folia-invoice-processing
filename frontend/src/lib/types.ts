export type Decision = 'APPROVED' | 'APPROVED_WITH_NOTE' | 'NEEDS_REVIEW' | 'REJECTED'
export type Severity = 'PASS' | 'INFO' | 'WARN' | 'HOLD' | 'BLOCK'
export type StageKey =
  | 'ingest' | 'extract' | 'verify' | 'normalize' | 'vendor'
  | 'po_match' | 'reconcile' | 'duplicates' | 'rules' | 'decide'

export type EventStatus =
  | 'run_started' | 'stage_started' | 'stage_completed' | 'stage_failed'
  | 'stage_skipped' | 'run_completed' | 'review' | 'superseded'

/* eslint-disable @typescript-eslint/no-explicit-any -- stage payloads and rule evidence are free-form JSON whose shape differs per stage; they are read field by field where shown */
export interface RunEvent {
  seq: number
  stage: string
  status: EventStatus
  detail: string
  payload: Record<string, any>
  ts: string
}

export interface RunRow {
  id: number
  file_name: string
  source: string
  scenario_id: string | null
  status: string
  decision: Decision | null
  trust_level: 'high' | 'medium' | 'low' | null
  doc_kind: string | null
  extractor_used: string | null
  vendor_name: string | null
  invoice_no: string | null
  total: string | null
  summary: string | null
  /** one line, about 12 words: shown by default; `summary` is the full reason */
  short_reason?: string | null
  next_action: string | null
  invoice_id: number | null
  started_at: string
  finished_at: string | null
  duration_ms: number | null
  /** the failed run this one re-read ("Try reading again") */
  retry_of: number | null
  invoice_status?: string | null
}

export interface RuleResult {
  code: string
  severity: Severity
  title: string
  /** one-line version of `message` */
  short?: string
  message: string
  evidence: Record<string, any>
}

export interface RunDetail {
  run: RunRow
  stage_defs: { key: StageKey; label: string }[]
  stages: Record<string, { status: string; detail: string; payload: Record<string, any> }>
  events: RunEvent[]
  rules: RuleResult[]
  invoice: {
    id: number
    status: string
    decision: Decision
    po_id: number | null
    po_number: string | null
    invoice_no: string | null
    subtotal: string | null
    tax: string | null
    total: string | null
    billed: boolean
  } | null
  reviews: { action: string; reason: string; reviewer: string; ts: string; previous_status: string; new_status: string }[]
  file_url: string
  /** extraction failed and the item still waits for review, so the file can be read again */
  can_retry: boolean
}

export interface Scenario {
  id: string
  title: string
  description: string
  file: string
  sha256: string
  vendor: string
  layout: string
  expected: Decision
  headline: boolean
  total: string
  talk_track: string
}

export interface Stats {
  total_runs: number
  /** distinct invoices (PDFs); the outcome counts below add up to this */
  total_documents: number
  approved: number
  approved_with_note: number
  needs_review: number
  rejected: number
  approved_by_reviewer: number
  pending_review: number
  value_auto_approved: string
  value_reviewer_approved: string
  value_held: string
  value_blocked: string
  avg_duration_ms: number
  touchless_rate: number
  top_rules: { rule: string; code: string; key: string; title: string; severity: 'WARN' | 'HOLD' | 'BLOCK'; count: number }[]
  running: number
  extractor: string
}

export interface QueueItem {
  invoice_id: number
  run_id: number | null
  invoice_no: string | null
  total: string | null
  vendor_name: string | null
  po_number: string | null
  trust_level: string | null
  summary: string | null
  short_reason?: string | null
  next_action: string | null
  fraud_flag: boolean
  /** extraction failed: no reliable fields, so no risk level and no Approve */
  unread?: boolean
  can_approve?: boolean
  can_retry?: boolean
  risk_score: number
  reasons: { code: string; severity: Severity; title: string; short?: string; message: string }[]
  created_at: string
}

export interface POLine {
  id: number
  line_no: number
  description: string
  qty: string
  unit_price: string
  uom: string
  qty_billed: string
  qty_remaining: string
}

export interface PO {
  id: number
  po_number: string
  vendor_id: number
  vendor_name: string | null
  currency: string
  total: string
  billed_amount: string
  remaining: string
  over_tolerance: boolean
  status: string
  created_at: string
  description: string
  lines: POLine[]
  invoices: {
    invoice_id: number
    run_id: number | null
    invoice_no: string | null
    subtotal: string | null
    total: string | null
    status: string
    decision: Decision | null
    billed: boolean
    origin: string
    invoice_date: string | null
  }[]
}

export interface PolicyResponse {
  raw_yaml: string
  policy: Record<string, any>
  rules: { code: string; name: string; description: string; severity: string }[]
  decision_map: { severity: string; decision: Decision }[]
}

export interface SuiteRow {
  id: string
  title: string
  file: string
  expected: Decision
  actual: string | null
  passed: boolean | null
  status: 'pending' | 'running' | 'done'
  run_id: number | null
  summary?: string | null
  short_reason?: string | null
  duration_ms?: number | null
}

export interface Suite {
  id: string
  status: 'queued' | 'running' | 'completed'
  started_at: string
  finished_at?: string
  extractor: string
  passed: number
  rows: SuiteRow[]
}

