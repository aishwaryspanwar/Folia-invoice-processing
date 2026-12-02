/**
 * Motion system. One place for timing + easing so every animation speaks the same language.
 *
 * Principles applied here:
 *  - Timing: four duration tokens, nothing ad hoc.
 *  - Slow in, slow out: eases accelerate/decelerate; nothing moves linearly.
 *  - Interruptible motion: helpers use `overwrite: 'auto'` and tween from the *current* value,
 *    so a new interaction retargets a running animation instead of queueing behind it.
 *  - Arcs: particle bursts move on curved paths (separate x / y easing).
 *  - Solid drawing: card tilt uses one perspective + one light direction everywhere.
 *  - Origin awareness: dialogs grow out of the element that opened them.
 */
import gsap from 'gsap'
import { useEffect, type RefObject } from 'react'
import { prefersReducedMotion } from './utils'

export const DUR = { micro: 0.15, short: 0.25, medium: 0.4, long: 0.65 } as const

export const EASE = {
  out: 'power3.out', // entering: fast start, gentle landing
  inOut: 'power3.inOut', // moving between two resting states
  in: 'power3.in', // leaving / falling
  slam: 'power4.in', // the moment before impact
  overshoot: 'back.out(2.2)', // pops that settle
  settle: 'elastic.out(1, 0.45)', // follow-through after impact
} as const

/* ---- origin awareness: remember where the last press happened ------------------------------ */
export const lastPointer = { x: typeof window !== 'undefined' ? window.innerWidth / 2 : 0, y: typeof window !== 'undefined' ? window.innerHeight / 2 : 0 }
if (typeof window !== 'undefined') {
  window.addEventListener('pointerdown', (e) => {
    lastPointer.x = e.clientX
    lastPointer.y = e.clientY
  }, { capture: true, passive: true })
}

/** Grow `el` out of the last press point (or its own centre for keyboard opens). */
export function growFromOrigin(el: HTMLElement) {
  if (prefersReducedMotion()) return
  const r = el.getBoundingClientRect()
  const ox = Math.min(Math.max(lastPointer.x - r.left, 0), r.width)
  const oy = Math.min(Math.max(lastPointer.y - r.top, 0), r.height)
  gsap.fromTo(el, { scale: 0.55, opacity: 0, transformOrigin: `${ox}px ${oy}px` },
    { scale: 1, opacity: 1, duration: DUR.medium, ease: EASE.overshoot, overwrite: 'auto', clearProps: 'transform' })
}

/* ---- arcs + secondary action: a burst of sparks thrown on curved paths ---------------------- */
export function burst(host: HTMLElement, opts: { color?: string; count?: number; spread?: number } = {}) {
  if (prefersReducedMotion()) return
  const { color = '#397b68', count = 16, spread = 110 } = opts
  const r = host.getBoundingClientRect()
  const layer = document.createElement('div')
  Object.assign(layer.style, { position: 'fixed', left: '0', top: '0', width: '0', height: '0', pointerEvents: 'none', zIndex: '60' })
  document.body.appendChild(layer)
  const cx = r.left + r.width / 2
  const cy = r.top + r.height / 2
  const tl = gsap.timeline({ onComplete: () => layer.remove() })
  for (let i = 0; i < count; i++) {
    const s = document.createElement('span')
    const size = 4 + Math.random() * 5
    Object.assign(s.style, {
      position: 'absolute', left: `${cx}px`, top: `${cy}px`, width: `${size}px`, height: `${size}px`,
      borderRadius: i % 3 === 0 ? '2px' : '999px', background: i % 4 === 0 ? '#b2ed97' : color,
      boxShadow: `0 0 10px ${color}`,
    })
    layer.appendChild(s)
    const a = (i / count) * Math.PI * 2 + Math.random() * 0.4
    const dist = spread * (0.55 + Math.random() * 0.6)
    const dx = Math.cos(a) * dist
    const dy = Math.sin(a) * dist * 0.7
    // x decelerates while y accelerates downward → each spark travels a parabolic arc
    tl.to(s, { x: dx, duration: DUR.long + 0.25, ease: 'power2.out' }, 0)
    tl.to(s, { y: dy - 40, duration: (DUR.long + 0.25) * 0.45, ease: 'power2.out' }, 0)
    tl.to(s, { y: dy + 60, duration: (DUR.long + 0.25) * 0.55, ease: 'power2.in' }, (DUR.long + 0.25) * 0.45)
    tl.to(s, { opacity: 0, scale: 0.3, duration: DUR.short, ease: EASE.in }, DUR.long - 0.05)
  }
}

/* ---- exaggeration: an emphatic "no" ----------------------------------------------------------- */
export function shake(el: HTMLElement, strength = 10) {
  if (prefersReducedMotion()) return
  gsap.fromTo(el, { x: 0 }, {
    keyframes: [{ x: -strength }, { x: strength * 0.8 }, { x: -strength * 0.55 }, { x: strength * 0.3 }, { x: 0 }],
    duration: 0.45, ease: 'power1.inOut', overwrite: 'auto',
  })
}

/* ---- solid drawing: consistent 3D tilt + light sheen that follows the pointer ----------------- */
export function useTilt(ref: RefObject<HTMLElement | null>, max = 5) {
  useEffect(() => {
    const el = ref.current
    if (!el || prefersReducedMotion() || window.matchMedia('(pointer: coarse)').matches) return
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      const px = (e.clientX - r.left) / r.width - 0.5
      const py = (e.clientY - r.top) / r.height - 0.5
      el.style.setProperty('--sheen-x', `${(px + 0.5) * 100}%`)
      el.style.setProperty('--sheen-y', `${(py + 0.5) * 100}%`)
      gsap.to(el, { rotateY: px * max, rotateX: -py * max, transformPerspective: 900, duration: DUR.medium, ease: EASE.out, overwrite: 'auto' })
    }
    // follow-through: release springs back past zero and settles
    const leave = () => gsap.to(el, { rotateX: 0, rotateY: 0, duration: 0.9, ease: EASE.settle, overwrite: 'auto' })
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerleave', leave)
    return () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerleave', leave)
    }
  }, [ref, max])
}

/* ---- frequency of use: keyboard shortcuts for the most-used jumps ----------------------------- */
export function isTyping(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null
  return !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
}

/* ---- scroll reveal: elements rise into place the first time they scroll into view ------------------------ */
/**
 * Site-wide: every element marked `data-scroll-reveal` inside `scope` (including ones that render later, e.g. after
 * data loads or on another route) starts hidden and slightly lower, then rises in when it enters the viewport.
 * Elements entering together cascade with a small stagger; each reveals once. Reduced motion: nothing hidden.
 */
export function useScrollRevealAll(scope: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = scope.current
    if (!root || prefersReducedMotion()) return
    const io = new IntersectionObserver((entries) => {
      const entering = entries.filter((e) => e.isIntersecting).map((e) => e.target as HTMLElement)
      if (!entering.length) return
      entering.forEach((el) => { el.dataset.revealed = '1'; io.unobserve(el) })
      gsap.to(entering, { opacity: 1, y: 0, duration: 0.85, ease: 'expo.out', stagger: 0.06, clearProps: 'opacity,transform' })
    }, { rootMargin: '0px 0px -8% 0px' })
    const track = (el: HTMLElement) => {
      if (el.dataset.revealed || el.dataset.revealTracked) return
      el.dataset.revealTracked = '1'
      gsap.set(el, { opacity: 0, y: 28 })
      io.observe(el)
    }
    const scan = (node: ParentNode) => node.querySelectorAll<HTMLElement>('[data-scroll-reveal]').forEach(track)
    scan(root)
    const mo = new MutationObserver((muts) => {
      for (const m of muts) m.addedNodes.forEach((n) => {
        if (!(n instanceof HTMLElement)) return
        if (n.matches('[data-scroll-reveal]')) track(n)
        scan(n)
      })
    })
    mo.observe(root, { childList: true, subtree: true })
    return () => { mo.disconnect(); io.disconnect() }
  }, [scope])
}

/* ---- parallax: elements marked data-parallax drift against the scroll ------------------------ */
/**
 * Any element with `data-parallax="<speed>"` (inside `scope`, or the footer) is shifted vertically by how far the
 * page has scrolled past the point where it sits centred, times the speed. A positive speed lags behind the scroll (a deep
 * background), a negative one runs ahead of it (a foreground that lifts away). Uses the transform property, so
 * mark plain wrappers, never elements GSAP also animates (Tailwind translate utilities are fine: they use the
 * separate translate property). Halved under 768px, off with reduced motion. One scroll listener, one rAF.
 */
export function useParallaxAll(scope: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = scope.current
    if (!root || prefersReducedMotion()) return
    const shift = new WeakMap<HTMLElement, number>() // what we applied last frame, to measure the untransformed box
    let els: HTMLElement[] = []
    let raf = 0
    const collect = () => {
      els = [...root.querySelectorAll<HTMLElement>('[data-parallax]'), ...document.querySelectorAll<HTMLElement>('footer [data-parallax]')]
      update()
    }
    const update = () => {
      raf = 0
      const vh = window.innerHeight
      const sy = window.scrollY
      const maxScroll = document.documentElement.scrollHeight - vh
      const scale = window.innerWidth < 768 ? 0.5 : 1
      for (const el of els) {
        const speed = parseFloat(el.dataset.parallax || '0') * scale
        const r = el.getBoundingClientRect()
        const top = r.top - (shift.get(el) ?? 0)
        if (top > vh * 1.5 || top + r.height < -vh * 0.5) continue // far off screen: leave it
        // rest (no shift) at the scroll position that centres it, or the nearest one the page allows: page top
        // for a header, page bottom for the footer, so nothing starts out of place
        const rest = Math.min(maxScroll, Math.max(0, sy + top + r.height / 2 - vh / 2))
        const y = (sy - rest) * speed
        shift.set(el, y)
        el.style.transform = `translate3d(0, ${y.toFixed(1)}px, 0)`
      }
    }
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(update) }
    collect()
    // routes swap the page content: pick up new elements as they mount
    let pending = 0
    const mo = new MutationObserver(() => { if (!pending) pending = requestAnimationFrame(() => { pending = 0; collect() }) })
    mo.observe(root, { childList: true, subtree: true })
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => {
      mo.disconnect()
      if (raf) cancelAnimationFrame(raf)
      if (pending) cancelAnimationFrame(pending)
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
    }
  }, [scope])
}
