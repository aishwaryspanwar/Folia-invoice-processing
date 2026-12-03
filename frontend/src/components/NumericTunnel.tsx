import { useEffect, useRef } from 'react'
import { cn, prefersReducedMotion } from '@/lib/utils'

const COUNT = 110
const SPEED = 0.42 // depth units per second
const NEAR = 0.06
const LIME = '178, 237, 151'

type P = { x: number; y: number; z: number; s: string }

const amount = () => `₹${Math.round(1000 + Math.random() * 180000).toLocaleString('en-IN')}`
const digits = () => String(Math.floor(Math.random() * 10 ** (1 + Math.floor(Math.random() * 3))))
const spawn = (z = Math.random()): P => {
  // keep the centre clear so the tunnel reads as a tunnel, not a cloud
  const a = Math.random() * Math.PI * 2
  const r = 0.25 + Math.random() * 0.85
  return { x: Math.cos(a) * r, y: Math.sin(a) * r, z: NEAR + z * (1 - NEAR), s: Math.random() < 0.35 ? amount() : digits() }
}

/**
 * Numeric Tunnel Loader: digits and rupee amounts rush toward the viewer through a perspective tunnel, lime on
 * forest, drawn on one 2D canvas (no WebGL). Only while a run is reading or processing. The stage label under it
 * follows the real pipeline. `done` fades it out into the results. Reduced motion: one still frame.
 */
export function NumericTunnel({ label, done, className }: { label: string; done?: boolean; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const cv = canvas.current
    const ctx = cv?.getContext('2d')
    if (!cv || !ctx) return
    const pts = Array.from({ length: COUNT }, () => spawn())
    let raf = 0
    let last = 0
    let w = 0
    let h = 0
    const size = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = cv.clientWidth
      h = cv.clientHeight
      cv.width = Math.round(w * dpr)
      cv.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    }
    const draw = () => {
      ctx.clearRect(0, 0, w, h)
      const cx = w / 2
      const cy = h / 2
      const f = Math.min(w, h) * 0.42
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      // far ones first, so nearer numbers draw over them
      pts.sort((a, b) => b.z - a.z)
      for (const p of pts) {
        const k = 1 / p.z
        const x = cx + p.x * f * k
        const y = cy + p.y * f * k * 0.8
        if (x < -80 || x > w + 80 || y < -40 || y > h + 40) continue
        const fade = Math.min(1, (1 - p.z) * 2.2) * Math.min(1, (p.z - NEAR) / 0.08)
        ctx.font = `500 ${Math.min(42, 7 * k * 0.55)}px "Geist Mono Variable", ui-monospace, monospace`
        ctx.fillStyle = `rgba(${LIME}, ${(fade * 0.9).toFixed(3)})`
        ctx.fillText(p.s, x, y)
      }
    }
    const frame = (now: number) => {
      const dt = last ? Math.min(0.05, (now - last) / 1000) : 0
      last = now
      for (let i = 0; i < pts.length; i++) {
        pts[i].z -= dt * SPEED
        if (pts[i].z <= NEAR) pts[i] = spawn(1)
      }
      draw()
      raf = requestAnimationFrame(frame)
    }
    size()
    const ro = new ResizeObserver(() => { size(); if (prefersReducedMotion()) draw() })
    ro.observe(cv)
    if (prefersReducedMotion()) draw()
    else raf = requestAnimationFrame(frame)
    const onVis = () => {
      if (document.hidden) { cancelAnimationFrame(raf); raf = 0 }
      else if (!raf && !prefersReducedMotion()) { last = 0; raf = requestAnimationFrame(frame) }
    }
    document.addEventListener('visibilitychange', onVis)
    return () => { cancelAnimationFrame(raf); ro.disconnect(); document.removeEventListener('visibilitychange', onVis) }
  }, [])

  return (
    <div className={cn('transition-opacity duration-500 ease-out-cubic', done ? 'opacity-0' : 'opacity-100', className)} role="status" aria-live="polite">
      <canvas ref={canvas} aria-hidden className="absolute inset-0 h-full w-full" />
      <div className="pointer-events-none absolute inset-x-0 bottom-4 text-center">
        <span className="rounded-full bg-forest/70 px-3 py-1 text-[13px] font-medium text-lime backdrop-blur-sm">{label}</span>
      </div>
    </div>
  )
}
