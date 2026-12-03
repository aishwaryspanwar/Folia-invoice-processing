import { useLayoutEffect, useRef } from 'react'
import { cn, prefersReducedMotion } from '@/lib/utils'

const DURATION = 0.7 // s, whole effect
const RESOLVE = 0.52 // s, one word group going from coarse blocks to crisp
const ACCENT_DELAY = 0.16 // s, the italic serif word resolves last
const MAX_BLOCK = 16 // px, coarsest grid cell

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3)
// a stable pseudo-random value per grid cell, so the fill-in does not flicker between frames
const cellNoise = (x: number, y: number) => {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453
  return s - Math.floor(s)
}

type Word = { text: string; x: number; y: number; w: number; h: number; font: string; accent: boolean }

/**
 * Pixel Text Fill: the page title appears as a coarse Pine pixel grid that fills in and resolves to crisp text
 * in about 700 ms, the italic serif word last. Plays once when the page mounts, never on hover. The real text is
 * in the DOM the whole time (only its opacity changes), so screen readers and layout never see the effect.
 * With reduced motion the text is simply there.
 */
export function PixelTitle({ title, accent, className, onDark }: { title: string; accent?: string; className?: string; onDark?: boolean }) {
  const h1 = useRef<HTMLHeadingElement>(null)
  const text = useRef<HTMLSpanElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)

  useLayoutEffect(() => {
    const el = h1.current
    const txt = text.current
    const cv = canvas.current
    if (!el || !txt || !cv) return
    if (prefersReducedMotion()) { txt.style.opacity = '1'; cv.remove(); return }
    txt.style.opacity = '0'
    let raf = 0
    let cancelled = false

    const start = () => {
      if (cancelled) return
      const ctx = cv.getContext('2d')
      if (!ctx) { txt.style.opacity = '1'; return }
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      const box = cv.getBoundingClientRect()
      cv.width = Math.round(box.width * dpr)
      cv.height = Math.round(box.height * dpr)
      const words: Word[] = [...txt.querySelectorAll<HTMLElement>('[data-w]')].flatMap((s) => {
        const cs = getComputedStyle(s)
        return [...s.getClientRects()].map((r) => ({
          text: s.textContent ?? '', x: r.left - box.left, y: r.top - box.top, w: r.width, h: r.height,
          font: `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`, accent: s.dataset.w === 'accent',
        }))
      })
      const color = onDark ? '#8fd3b5' : '#397b68'
      const off = document.createElement('canvas')
      const octx = off.getContext('2d')!

      const drawWord = (wd: Word, p: number) => {
        if (p <= 0) return
        const e = easeOutCubic(Math.min(1, p))
        const block = Math.max(1, Math.round(MAX_BLOCK * (1 - e)))
        const fill = Math.min(1, 0.3 + e * 1.4) // share of cells lit: the grid fills in as it sharpens
        const cw = Math.ceil(wd.w / block) + 2
        const ch = Math.ceil(wd.h / block) + 2
        off.width = cw
        off.height = ch
        octx.setTransform(1 / block, 0, 0, 1 / block, 0, 0)
        octx.font = wd.font
        octx.fillStyle = color
        octx.textBaseline = 'alphabetic'
        const m = octx.measureText(wd.text)
        const asc = m.fontBoundingBoxAscent ?? m.actualBoundingBoxAscent
        const desc = m.fontBoundingBoxDescent ?? m.actualBoundingBoxDescent
        octx.fillText(wd.text, 0, (wd.h - (asc + desc)) / 2 + asc)
        if (fill < 1 && block > 1) {
          octx.setTransform(1, 0, 0, 1, 0, 0)
          for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (cellNoise(x + wd.x, y + wd.y) > fill) octx.clearRect(x, y, 1, 1)
        }
        ctx.imageSmoothingEnabled = false
        ctx.drawImage(off, 0, 0, cw, ch, wd.x * dpr, wd.y * dpr, cw * block * dpr, ch * block * dpr)
      }

      const t0 = performance.now()
      const frame = (now: number) => {
        const t = (now - t0) / 1000
        ctx.clearRect(0, 0, cv.width, cv.height)
        for (const wd of words) drawWord(wd, (t - (wd.accent ? ACCENT_DELAY : 0)) / RESOLVE)
        if (t < DURATION - 0.15) { raf = requestAnimationFrame(frame); return }
        // hand over to the real, crisp text with a short cross-fade
        txt.style.transition = 'opacity 150ms cubic-bezier(0.33, 1, 0.68, 1)'
        cv.style.transition = 'opacity 150ms cubic-bezier(0.33, 1, 0.68, 1)'
        txt.style.opacity = '1'
        cv.style.opacity = '0'
      }
      raf = requestAnimationFrame(frame)
    }
    // measure in the real font, or the pixels would not line up with the text they become
    document.fonts.ready.then(start)
    return () => { cancelled = true; cancelAnimationFrame(raf); txt.style.opacity = '1' }
  }, [title, accent, onDark])

  return (
    <h1 ref={h1} className={cn('relative', className)}>
      <span ref={text} className="block">
        {title.split(' ').map((w, i) => <span key={i} data-w="main">{w}{' '}</span>)}
        {accent && <span data-w="accent" className={cn('font-serif font-normal italic tracking-normal', onDark ? 'text-lime' : 'text-pine-deep')}>{accent}</span>}
      </span>
      <canvas ref={canvas} aria-hidden className="pointer-events-none absolute inset-0 h-full w-full" />
    </h1>
  )
}
