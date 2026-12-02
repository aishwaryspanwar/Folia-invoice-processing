import type {
  Health, PO, PolicyResponse, QueueItem, RunDetail, RunRow, Scenario, Stats, Suite,
} from './types'

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`
    try {
      const body = await res.json()
      if (body?.detail) {
        msg = typeof body.detail === 'string' ? body.detail : body.detail.map((d: { msg: string }) => d.msg).join('; ')
      }
    } catch {
      /* not json */
    }
    throw new ApiError(res.status, msg)
  }
  return res.json() as Promise<T>
}

const post = <T,>(path: string, body?: unknown) =>
  req<T>(path, {
    method: 'POST',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })

export const api = {
  health: () => req<Health>('/api/health'),
  upload: (file: File) => {
    const fd = new FormData()
    fd.append('file', file)
    return req<{ run_id: number }>('/api/runs', { method: 'POST', body: fd })
  },
  runDemo: (id: string) => post<{ run_id: number }>(`/api/runs/demo/${id}`),
  retryRun: (id: number) => post<{ run_id: number }>(`/api/runs/${id}/retry`),
  runs: (params: Record<string, string | number | undefined> = {}) => {
    const qs = new URLSearchParams()
    Object.entries(params).forEach(([k, v]) => v !== undefined && v !== '' && qs.set(k, String(v)))
    return req<{ items: RunRow[]; total: number; page: number; page_size: number }>(`/api/runs?${qs}`)
  },
  run: (id: number) => req<RunDetail>(`/api/runs/${id}`),
  review: (invoiceId: number, action: 'approve' | 'reject' | 'override', reason: string) =>
    post<{ ok: boolean; status: string }>(`/api/review/${invoiceId}`, { action, reason }),
  queue: () => req<QueueItem[]>('/api/review/queue'),
  pos: () => req<PO[]>('/api/pos'),
  policy: () => req<PolicyResponse>('/api/policy'),
  stats: () => req<Stats>('/api/stats'),
  demoInvoices: () => req<Scenario[]>('/api/demo/invoices'),
  resetDemo: () => post<{ ok: boolean }>('/api/demo/reset'),
  startSuite: () => post<{ suite_id: string }>('/api/demo/suite'),
  suite: (id: string) => req<Suite>(`/api/demo/suite/${id}`),
  latestSuite: () => req<Suite | null>('/api/demo/suite'),
}
