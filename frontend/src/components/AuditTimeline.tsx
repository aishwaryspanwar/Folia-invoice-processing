import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { clock } from '@/lib/format'
import type { RunEvent } from '@/lib/types'
import { cn } from '@/lib/utils'

const STATUS_STYLE: Record<string, string> = {
  run_started: 'text-info',
  stage_started: 'text-ink-400',
  stage_completed: 'text-ok',
  stage_failed: 'text-bad',
  stage_skipped: 'text-ink-500',
  run_completed: 'text-accent',
  review: 'text-note',
  superseded: 'text-ink-400',
}

export function AuditTimeline({ events }: { events: RunEvent[] }) {
  const [open, setOpen] = useState<number | null>(null)
  return (
    <div className="rounded-xl ring-1 ring-white/[0.06]">
      <div className="grid grid-cols-[34px_100px_92px_120px_1fr] gap-3 border-b border-white/[0.06] bg-white/[0.02] px-3 py-2 text-[11px] font-medium uppercase tracking-wider text-ink-500">
        <span>#</span><span>Time</span><span>Stage</span><span>Event</span><span>Detail</span>
      </div>
      <ol className="divide-y divide-white/[0.04] font-mono text-[11.5px]">
        {events.map((e) => {
          const hasPayload = e.payload && Object.keys(e.payload).length > 0
          return (
            <li key={e.seq}>
              <button
                className="grid w-full grid-cols-[34px_100px_92px_120px_1fr] items-start gap-3 px-3 py-1.5 text-left hover:bg-white/[0.02]"
                onClick={() => hasPayload && setOpen(open === e.seq ? null : e.seq)}
              >
                <span className="text-ink-500 tnum">{e.seq}</span>
                <span className="text-ink-400 tnum">{clock(e.ts)}</span>
                <span className="text-ink-200">{e.stage}</span>
                <span className={cn(STATUS_STYLE[e.status])}>{e.status}</span>
                <span className="flex min-w-0 items-start gap-1 font-sans text-[12px] text-ink-300">
                  {hasPayload && <ChevronRight className={cn('mt-0.5 size-3 shrink-0 transition-transform', open === e.seq && 'rotate-90')} />}
                  <span className="line-clamp-2">{e.detail}</span>
                </span>
              </button>
              {open === e.seq && (
                <pre className="scrollbar-thin mx-3 mb-2 max-h-80 overflow-auto rounded-lg bg-black/40 p-3 text-[11px] leading-relaxed text-ink-300">
                  {JSON.stringify(e.payload, null, 2)}
                </pre>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}
