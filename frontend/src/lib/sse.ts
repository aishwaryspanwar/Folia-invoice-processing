import { useEffect, useMemo, useRef, useState } from 'react'
import type { RunEvent, StageKey } from './types'

export type StageState = 'pending' | 'running' | 'done' | 'failed' | 'skipped'

export interface StreamState {
  events: RunEvent[]
  stages: Partial<Record<StageKey, { state: StageState; detail: string; payload: Record<string, unknown>; ts?: string }>>
  current: StageKey | null
  completed: boolean
  decision: string | null
  error: string | null
  /** the server said this run no longer exists (e.g. cleared by a demo reset) */
  gone: boolean
}

/**
 * Subscribes to /api/runs/:id/stream. The server replays every stored event first, then streams
 * live ones — so the same hook powers both the live view and replay of historical runs.
 */
export function useRunStream(runId: number | null): StreamState {
  const [events, setEvents] = useState<RunEvent[]>([])
  const [error, setError] = useState<string | null>(null)
  const [gone, setGone] = useState(false)
  const seen = useRef<Set<number>>(new Set())

  useEffect(() => {
    if (!runId) return
    seen.current = new Set()
    setEvents([])
    setError(null)
    setGone(false)
    const es = new EventSource(`/api/runs/${runId}/stream`)
    let done = false
    es.onmessage = (msg) => {
      const ev = JSON.parse(msg.data) as RunEvent
      if (seen.current.has(ev.seq)) return
      seen.current.add(ev.seq)
      setEvents((prev) => [...prev, ev])
      if (ev.status === 'run_completed') {
        done = true
        es.close()
      }
    }
    es.onerror = (e) => {
      // a named "error" event from the server carries data (e.g. the run was deleted by a reset): that is
      // final, so stop instead of letting EventSource reconnect forever. A bare network error has no data.
      if ((e as MessageEvent).data) {
        done = true
        es.close()
        setGone(true)
        return
      }
      if (!done) setError('Live connection interrupted — retrying…')
    }
    es.onopen = () => setError(null)
    return () => es.close()
  }, [runId])

  return useMemo(() => {
    const stages: StreamState['stages'] = {}
    let current: StageKey | null = null
    let completed = false
    let decision: string | null = null
    for (const ev of events) {
      const key = ev.stage as StageKey
      if (ev.status === 'stage_started') {
        stages[key] = { state: 'running', detail: ev.detail, payload: {}, ts: ev.ts }
        current = key
      } else if (ev.status === 'stage_completed') {
        stages[key] = { state: 'done', detail: ev.detail, payload: ev.payload, ts: ev.ts }
      } else if (ev.status === 'stage_failed') {
        stages[key] = { state: 'failed', detail: ev.detail, payload: ev.payload, ts: ev.ts }
      } else if (ev.status === 'stage_skipped') {
        stages[key] = { state: 'skipped', detail: ev.detail, payload: {}, ts: ev.ts }
      } else if (ev.status === 'run_completed') {
        completed = true
        decision = (ev.payload?.decision as string) ?? null
        current = null
      }
    }
    return { events, stages, current, completed, decision, error, gone }
  }, [events, error, gone])
}
