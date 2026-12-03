import gsap from 'gsap'
import { useEffect, useRef } from 'react'
import { useLocation } from 'react-router-dom'
import { prefersReducedMotion } from '@/lib/utils'

/** Things the cursor frames: buttons, links, tabs, pill options, demo cards. */
const TARGETS = 'a[href], button:not(:disabled), [role="button"], [role="tab"], [role="radio"], summary, [data-cursor="target"]'
/** Where the native cursor comes back, so typing and selecting work as usual. */
const NATIVE = 'input, textarea, select, [contenteditable="true"], .react-pdf__Page'
const DOT = 14
const PAD = 6 // how far the highlight sits outside a target

type Mode = 'dot' | 'caret' | 'target' | 'native'

/**
 * Adaptive cursor. A small dot trails the pointer; over text it becomes a caret sized to that text; over a
 * button, link or card it grows into a soft highlight framing the element (with a slight magnetic pull); a
 * press squeezes it. Forest on light surfaces, lime on dark ones. Inputs get the native cursor back. Only for
 * a fine pointer that can hover, and never with reduced motion: touch and reduced-motion users keep the
 * system cursor. Decorative and pointer-events: none, so it never blocks anything.
 */
export function CustomCursor() {
  const el = useRef<HTMLDivElement>(null)
  const hideRef = useRef<() => void>(() => {})
  const { pathname } = useLocation()
  // a new page: hide until the mouse moves again, so no dot is left where the old page's element was
  useEffect(() => { hideRef.current() }, [pathname])

  useEffect(() => {
    const cursor = el.current
    const capable = window.matchMedia('(hover: hover) and (pointer: fine)').matches
    if (!cursor || !capable || prefersReducedMotion()) return
    const root = document.documentElement
    root.classList.add('custom-cursor')

    const toX = gsap.quickTo(cursor, 'x', { duration: 0.22, ease: 'power3.out' })
    const toY = gsap.quickTo(cursor, 'y', { duration: 0.22, ease: 'power3.out' })
    let mode: Mode = 'dot'
    let raf = 0
    let px = -100
    let py = -100
    let visible = false

    const shape = (next: Mode, vars: gsap.TweenVars) => {
      mode = next
      gsap.to(cursor, { ...vars, duration: next === 'target' ? 0.35 : 0.25, ease: 'power3.out', overwrite: 'auto' })
    }

    /** Is the pointer over actual text? Returns the font size of that text, or 0. */
    const textSizeAt = (x: number, y: number): number => {
      const doc = document as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null }
      const range = doc.caretRangeFromPoint?.(x, y)
      const node = range?.startContainer
      if (!range || !node || node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) return 0
      // the caret lands between two characters, and the point can be beside the text rather than on it: accept it
      // only if the character on either side of the caret actually contains the point
      const len = node.textContent.length
      const r = document.createRange()
      for (const i of [range.startOffset - 1, range.startOffset]) {
        if (i < 0 || i >= len) continue
        r.setStart(node, i)
        r.setEnd(node, i + 1)
        const box = r.getBoundingClientRect()
        if (x >= box.left - 2 && x <= box.right + 2 && y >= box.top && y <= box.bottom) {
          return parseFloat(getComputedStyle(node.parentElement as Element).fontSize) || 0
        }
      }
      return 0
    }

    const update = () => {
      raf = 0
      const under = document.elementFromPoint(px, py) as HTMLElement | null
      const dark = !!under?.closest('[data-surface="dark"], .on-forest, .forest-surface, [data-backdrop]')
      cursor.dataset.tone = dark ? 'dark' : 'light'

      if (!under || under.closest(NATIVE)) {
        if (mode !== 'native') shape('native', { opacity: 0, scale: 0.6 })
        return
      }
      // scramble links run their own effect: the cursor only grows over them, no frame and no pull
      if (under.closest('[data-cursor="grow"]')) {
        toX(px)
        toY(py)
        shape('dot', { width: DOT * 2.2, height: DOT * 2.2, borderRadius: DOT * 2.2, opacity: 1, scale: 1 })
        cursor.dataset.mode = 'dot'
        return
      }
      const target = under.closest<HTMLElement>(TARGETS)
      if (target && target.getBoundingClientRect().width < window.innerWidth * 0.9) {
        // frame the element, pulled slightly toward the pointer
        const r = target.getBoundingClientRect()
        const cx = r.left + r.width / 2
        const cy = r.top + r.height / 2
        toX(cx + (px - cx) * 0.08)
        toY(cy + (py - cy) * 0.08)
        const radius = parseFloat(getComputedStyle(target).borderTopLeftRadius) || 10
        shape('target', { width: r.width + PAD * 2, height: r.height + PAD * 2, borderRadius: Math.min(radius + PAD, (r.height + PAD * 2) / 2), opacity: 1, scale: 1 })
        cursor.dataset.mode = 'target'
        return
      }
      toX(px)
      toY(py)
      const size = textSizeAt(px, py)
      if (size) {
        // the caret takes the height of the text under it: tall on a headline, small on body copy
        shape('caret', { width: Math.max(2, size * 0.06), height: size * 1.15, borderRadius: 2, opacity: 1, scale: 1 })
        cursor.dataset.mode = 'caret'
      } else {
        shape('dot', { width: DOT, height: DOT, borderRadius: DOT, opacity: 1, scale: 1 })
        cursor.dataset.mode = 'dot'
      }
    }

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      px = e.clientX
      py = e.clientY
      if (!visible) {
        visible = true
        gsap.set(cursor, { x: px, y: py })
        gsap.to(cursor, { opacity: 1, duration: 0.2 })
      }
      if (!raf) raf = requestAnimationFrame(update)
    }
    // keep framing the right element while the page scrolls under a still pointer
    const onScroll = () => { if (visible && !raf) raf = requestAnimationFrame(update) }
    const hide = () => {
      visible = false
      gsap.killTweensOf(cursor, 'opacity')
      gsap.to(cursor, { opacity: 0, duration: 0.15 })
    }
    hideRef.current = hide
    const onLeave = hide
    // mouseout with no element to go to: the pointer left the window
    const onOut = (e: MouseEvent) => { if (!e.relatedTarget) hide() }
    const onDown = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') { hide(); return } // a touch or pen on a hybrid device: never show the dot
      gsap.to(cursor, { scale: 0.86, duration: 0.12, ease: 'power2.out' })
    }
    // after a click the page under the pointer often changes (a dialog, a new route): look again
    const onUp = () => {
      gsap.to(cursor, { scale: 1, duration: 0.3, ease: 'back.out(3)' })
      if (visible && !raf) raf = requestAnimationFrame(update)
    }

    window.addEventListener('pointermove', onMove, { passive: true })
    window.addEventListener('scroll', onScroll, { passive: true })
    document.documentElement.addEventListener('pointerleave', onLeave)
    document.addEventListener('mouseout', onOut)
    window.addEventListener('blur', hide)
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('pointerup', onUp)
    return () => {
      hideRef.current = () => {}
      document.removeEventListener('mouseout', onOut)
      window.removeEventListener('blur', hide)
      root.classList.remove('custom-cursor')
      if (raf) cancelAnimationFrame(raf)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('scroll', onScroll)
      document.documentElement.removeEventListener('pointerleave', onLeave)
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('pointerup', onUp)
    }
  }, [])

  return <div ref={el} aria-hidden data-mode="dot" data-tone="light" className="custom-cursor-el" />
}
