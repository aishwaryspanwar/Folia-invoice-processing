import type { StageKey } from '@/lib/types'

export const STAGES: { key: StageKey; label: string; blurb: string }[] = [
  { key: 'ingest', label: 'Ingest', blurb: 'Fingerprint the file, detect digital vs scanned' },
  { key: 'extract', label: 'Extract', blurb: 'AI reads the invoice into a strict schema' },
  { key: 'verify', label: 'Verify', blurb: 'Check the AI’s work: maths, grounding, GSTIN' },
  { key: 'normalize', label: 'Normalize', blurb: 'Exact money, canonical numbers, tax split' },
  { key: 'vendor', label: 'Vendor', blurb: 'Who is this, and are they approved?' },
  { key: 'po_match', label: 'PO match', blurb: 'Find the purchase order' },
  { key: 'reconcile', label: 'Reconcile', blurb: 'Prices, quantities, remaining balance' },
  { key: 'duplicates', label: 'Duplicates', blurb: 'Have we seen this invoice before?' },
  { key: 'rules', label: 'Rules', blurb: '17 deterministic policy rules' },
  { key: 'decide', label: 'Decide', blurb: 'Most severe finding sets the outcome' },
]
