import { cn } from '@/lib/utils'

/** Segmented pill bar meter: filled segments in a violet gradient, the rest dim. */
export function SegMeter({ value, segments = 28, height = 26, color, className, label }: {
  value: number // 0..1
  segments?: number
  height?: number
  color?: string // override fill colour (e.g. semantic)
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
                ? color ?? `linear-gradient(180deg, ${mix('#b9a2fb', '#8538fd', t)}, ${mix('#8538fd', '#5e18ec', t)})`
                : 'rgb(255 255 255 / 0.09)',
              opacity: on ? 1 : 0.9,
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
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} stroke={colors[i] ?? 'rgb(255 255 255 / 0.1)'} strokeWidth={7} strokeLinecap="round" />
        })}
        <circle cx={c} cy={c} r={r - 26} fill="none" stroke="rgb(255 255 255 / 0.12)" strokeDasharray="2 5" />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  )
}

/** "01 ─────────── Title" section header from the reference's case-study rhythm. */
export function SectionHeader({ index, title, right, className }: { index?: number; title: string; right?: React.ReactNode; className?: string }) {
  return (
    <div className={cn('mb-4 flex items-center justify-between gap-3 border-b border-white/[0.07] pb-3', className)}>
      <div className="flex items-baseline gap-3">
        {index !== undefined && (
          <span className="text-[15px] tnum"><span className="text-ink-500">0</span><span className="text-ink-100">{index}</span></span>
        )}
        <h2 className="text-[15px] font-medium text-ink-100">{title}</h2>
      </div>
      {right}
    </div>
  )
}
