import { FILL } from '@/lib/format'
import { cn } from '@/lib/utils'

/** Segmented pill bar meter: filled segments fade pine → lime, the rest a light track. */
export function SegMeter({ value, segments = 28, height = 26, color, track = FILL.track, className, label }: {
  value: number // 0..1
  segments?: number
  height?: number
  color?: string // override fill colour (e.g. semantic)
  track?: string // colour of the unfilled segments
  className?: string
  label?: string
}) {
  const filled = Math.round(Math.max(0, Math.min(1, value)) * segments)
  return (
    <div className={cn('flex items-stretch gap-[3px]', className)} style={{ height }} role="meter" aria-valuenow={Math.round(value * 100)} aria-valuemin={0} aria-valuemax={100} aria-label={label}>
      {Array.from({ length: segments }, (_, i) => {
        const on = i < filled
        const t = filled > 1 ? i / (filled - 1) : 1
        return (
          <span
            key={i}
            className="flex-1 rounded-full transition-colors duration-500"
            style={{
              background: on
                ? color ?? `linear-gradient(180deg, ${mix(FILL.okLight, FILL.ok, 1 - t)}, ${mix('#5fa486', FILL.ok, 1 - t)})`
                : track,
            }}
          />
        )
      })}
    </div>
  )
}

function mix(a: string, b: string, t: number) {
  const pa = [1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16))
  const pb = [1, 3, 5].map((i) => parseInt(b.slice(i, i + 2), 16))
  return `rgb(${pa.map((v, i) => Math.round(v + (pb[i] - v) * t)).join(' ')})`
}

/** Ring of rounded segments; each slice of `parts` gets a share of the segments. */
export function SegGauge({ parts, size = 180, segments = 40, children }: {
  parts: { value: number; color: string; key: string }[]
  size?: number
  segments?: number
  children?: React.ReactNode
}) {
  const total = parts.reduce((s, p) => s + p.value, 0)
  const colors: string[] = []
  if (total > 0) {
    let acc = 0
    parts.forEach((p) => {
      const n = Math.round(((acc + p.value) / total) * segments) - Math.round((acc / total) * segments)
      for (let i = 0; i < n; i++) colors.push(p.color)
      acc += p.value
    })
  }
  const r = size / 2 - 12
  const c = size / 2
  return (
    <div className="relative" style={{ width: size, height: size }}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden>
        {Array.from({ length: segments }, (_, i) => {
          const a = (i / segments) * Math.PI * 2 - Math.PI / 2
          const len = 14
          const x1 = c + Math.cos(a) * (r - len)
          const y1 = c + Math.sin(a) * (r - len)
          const x2 = c + Math.cos(a) * r
          const y2 = c + Math.sin(a) * r
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={colors[i] ?? FILL.track} strokeWidth={7} strokeLinecap="round" />
        })}
        <circle cx={c} cy={c} r={r - 26} fill="none" stroke="#cdd5cf" strokeDasharray="2 5" />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  )
}

/** "01  Title" section header: a numbered dark pill, the title, optional controls on the right. */
export function SectionHeader({ index, title, right, className }: { index?: number; title: string; right?: React.ReactNode; className?: string }) {
  return (
    <div data-parallax="-0.05" className={cn('mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-ink-700 pb-3', className)}>
      <div className="flex items-center gap-3">
        {index !== undefined && <span className="eyebrow tnum">0{index}</span>}
        <h2 className="text-[18px] font-medium text-ink-100">{title}</h2>
      </div>
      {right}
    </div>
  )
}
