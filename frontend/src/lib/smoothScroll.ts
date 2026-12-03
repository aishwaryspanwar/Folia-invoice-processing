import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import Lenis from 'lenis'
import 'lenis/dist/lenis.css'
import { useEffect } from 'react'
import { prefersReducedMotion } from './utils'

gsap.registerPlugin(ScrollTrigger)

let lenis: Lenis | null = null
let paused = false // remembered, so a pause requested before Lenis starts still applies

/**
 * Inertia ("glide and settle") page scrolling with Lenis, at its default lerp of 0.1.
 * Off when the person prefers reduced motion. Inner scroll areas (PDF preview, payloads, YAML) keep scrolling
 * natively, and while a dialog holds the scroll lock the page behind it stays put.
 */
export function useSmoothScroll() {
  useEffect(() => {
    if (prefersReducedMotion()) return
    lenis = new Lenis({
      autoRaf: true,
      lerp: 0.1,
      smoothWheel: true,
      anchors: true, // in-page links like #check glide too
      allowNestedScroll: true,
      // a Radix dialog locks body scroll (data-scroll-locked); leave wheel events to it then
      prevent: (node) => document.body.hasAttribute('data-scroll-locked') || !!node.closest('[role="dialog"]'),
    })
    // scrubbed ScrollTriggers (the audit timeline) follow Lenis's eased position, not the raw wheel
    lenis.on('scroll', ScrollTrigger.update)
    if (paused) lenis.stop()
    return () => {
      lenis?.destroy()
      lenis = null
    }
  }, [])
}

/** Jump (not glide) to a position, e.g. the top of a newly opened page. */
export function jumpTo(top: number) {
  if (lenis) lenis.scrollTo(top, { immediate: true, force: true })
  else window.scrollTo({ top, behavior: 'instant' as ScrollBehavior })
}

/** Glide to an element if smooth scrolling is on; otherwise jump. */
export function scrollToElement(el: HTMLElement) {
  if (lenis) {
    lenis.resize() // content may have just rendered; without this the target is capped at the old page height
    lenis.scrollTo(el, { offset: -96 })
  }
  else el.scrollIntoView({ block: 'start' })
}

/** Hold the page still (e.g. under the intro overlay) without tearing smooth scrolling down. */
export function setSmoothScrollPaused(value: boolean) {
  paused = value
  if (!lenis) return
  if (value) lenis.stop()
  else lenis.start()
}
