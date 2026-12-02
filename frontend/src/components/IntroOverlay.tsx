import gsap from 'gsap'
import { useLayoutEffect, useRef, useState } from 'react'
import { finishIntro, PLAY_INTRO } from '@/lib/intro'
import { setSmoothScrollPaused } from '@/lib/smoothScroll'

const F_TOP = 'M110 198 L110 135 A36 36 0 0 1 146 99 L275 99 Q282 99 282 106 L282 130 A22 22 0 0 1 260 152 L192 152 C152 152 120 168 110 198 Z'
const F_ARM = 'M110 250 C119 204 153 168 206 168 L276 168 Q282 168 282 174 L282 197 A25 25 0 0 1 257 222 L196 222 A26 26 0 0 0 170 248 L170 285 L125 285 A15 15 0 0 1 110 270 Z'
const TILE_SIZE = 'min(200px, 44vw)'
// the F sits in the tile's 200 x 200 box at (48, 44), 104 wide
const LOGO_TRANSFORM = 'translate(48 44) scale(0.6015) translate(-110 -99)'
// the point the F zooms into: where its two strokes meet, so the zoomed view is all bold diagonals
const ZOOM_ORIGIN = '96 118'

/**
 * The logo tile, drawn as SVG in a 200 x 200 box: the flat lime tile with the forest F (the header logo), plus a
 * glass layer that fades in on top of it (a bright rim with a magenta and cyan fringe, an inner bevel line along
 * the top, shade along the bottom). The F is clipped to the tile so it can zoom inside it. index.html carries
 * the flat tile as the static first frame; keep the two in step.
 */
function LogoTile() {
  const r = { x: 0, y: 0, width: 200, height: 200, rx: 56 }
  return (
    <svg viewBox="0 0 200 200" className="absolute inset-0 h-full w-full overflow-visible">
      <defs>
        <clipPath id="intro-clip"><rect {...r} /></clipPath>
        <radialGradient id="intro-body" cx="0.35" cy="0.18" r="0.95">
          <stop offset="0" stopColor="#c8f7b2" /><stop offset="0.55" stopColor="#b2ed97" /><stop offset="1" stopColor="#97d67f" />
        </radialGradient>
        <linearGradient id="intro-bevel" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0.95" /><stop offset="0.3" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id="intro-shade" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.7" stopColor="#132c24" stopOpacity="0" /><stop offset="1" stopColor="#132c24" stopOpacity="0.28" />
        </linearGradient>
        <filter id="intro-soft" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="1.6" /></filter>
        <filter id="intro-glow" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="5" /></filter>
        {/* a gentle liquid smear on the F while it zooms */}
        <filter id="intro-liquid" x="-20%" y="-20%" width="140%" height="140%">
          <feTurbulence type="fractalNoise" baseFrequency="0.014" numOctaves="1" seed="3" />
          <feDisplacementMap in="SourceGraphic" scale="0" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
      <rect {...r} fill="url(#intro-body)" />
      <g clipPath="url(#intro-clip)">
        <g data-liquid filter="url(#intro-liquid)">
          <g data-zoom>
            <g transform={LOGO_TRANSFORM} fill="#132c24"><path d={F_TOP} /><path d={F_ARM} /></g>
          </g>
        </g>
      </g>
      {/* glass: hidden on the flat tile, faded in for the close-up */}
      <g data-glass opacity="0">
        <rect {...r} fill="url(#intro-shade)" />
        <rect {...r} fill="none" stroke="#fff" strokeOpacity="0.5" strokeWidth="10" filter="url(#intro-glow)" />
        <rect {...r} transform="translate(-1.6 1.2)" fill="none" stroke="#ff4fd8" strokeOpacity="0.7" strokeWidth="4" filter="url(#intro-soft)" />
        <rect {...r} transform="translate(1.6 -1.2)" fill="none" stroke="#3fe0ff" strokeOpacity="0.7" strokeWidth="4" filter="url(#intro-soft)" />
        <rect x="1.5" y="1.5" width="197" height="197" rx="54.5" fill="none" stroke="#fff" strokeWidth="3.5" filter="url(#intro-soft)" />
        <rect x="9" y="9" width="182" height="182" rx="48" fill="none" stroke="url(#intro-bevel)" strokeWidth="2.5" />
      </g>
    </svg>
  )
}

/**
 * First-load intro, about 4.1 s, after the lockup-to-glass reveal on miscstudio.nl:
 *  0.0-0.8  the tile (the static first frame from index.html) slides left as the FOLIA wordmark rises beside it
 *  0.8-1.3  the lockup holds
 *  1.3-1.9  the wordmark drops away; the tile glides to the centre, grows and turns to glass (rim, fringe, bevel)
 *  1.9-3.0  the F zooms up inside the glass with a slight liquid smear, until its strokes fill the tile
 *  3.0-3.5  it pulls back out, crisp, and the glass clears to the flat logo
 *  3.5-4.1  the tile flies into the header logo (FLIP) while the backdrop wipes upward; the page reveals from 3.8
 * Click, any key or "Skip" jumps to the end. Never shown with reduced motion. Decorative, so aria-hidden. The
 * overlay and the static first frame are both removed from the DOM when it finishes.
 */
export function IntroOverlay() {
  const [show, setShow] = useState(PLAY_INTRO)
  const root = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const staticLayer = () => document.getElementById('intro-static')?.remove()
    if (!show || !root.current) { staticLayer(); return }
    // The static first frame lives outside #root, so it would paint above this overlay. Our first frame is
    // identical to it, so hide it in this same frame (no flash) and remove it when the intro ends.
    const staticEl = document.getElementById('intro-static')
    if (staticEl) staticEl.style.visibility = 'hidden'
    const el = root.current
    const q = gsap.utils.selector(el)
    document.documentElement.style.overflow = 'hidden'
    setSmoothScrollPaused(true)
    const headerLogo = document.querySelector<HTMLElement>('header [data-logo-tile]')
    if (headerLogo) gsap.set(headerLogo, { opacity: 0 }) // the intro tile becomes it

    const end = () => {
      if (headerLogo) gsap.set(headerLogo, { clearProps: 'opacity' })
      document.documentElement.style.overflow = ''
      setSmoothScrollPaused(false)
      finishIntro()
      staticLayer()
      setShow(false)
    }

    const tile = q('[data-tile]')[0] as HTMLElement
    const word = q('[data-word]')[0] as HTMLElement
    const letters = q('[data-letters]')[0]
    const zoom = q('[data-zoom]')[0]
    const liquid = q('[data-liquid]')[0]
    const disp = q('feDisplacementMap')[0]
    const turb = q('feTurbulence')[0]
    gsap.set(letters, { yPercent: 110 }) // below the mask until the lockup

    let tl: gsap.core.Timeline | null = null
    let cancelled = false
    const build = () => {
    if (cancelled) return
    // lockup geometry: tile + gap + wordmark, scaled down to fit narrow screens, centred as a whole
    const tw = tile.offsetWidth
    const gap = tw * 0.16
    const ww = word.offsetWidth
    const k = Math.min(1, (window.innerWidth * 0.86) / (tw + gap + ww))
    const total = k * (tw + gap + ww)
    const tileX = -total / 2 + (k * tw) / 2
    const wordX = -total / 2 + k * (tw + gap)
    gsap.set(word, { x: wordX, yPercent: -50, scale: k, transformOrigin: '0% 50%' })
    const glassK = Math.min(window.innerHeight * 0.5, window.innerWidth * 0.72) / tw

    // where the tile has to land: the header logo's box (FLIP), measured when the flight starts
    const flip = () => {
      if (!headerLogo) return { x: 0, y: -window.innerHeight * 0.4, scale: 0.2 }
      const a = tile.getBoundingClientRect()
      const b = headerLogo.getBoundingClientRect()
      const cur = Number(gsap.getProperty(tile, 'scale')) || 1
      const curX = Number(gsap.getProperty(tile, 'x')) || 0
      const curY = Number(gsap.getProperty(tile, 'y')) || 0
      return { x: curX + b.left + b.width / 2 - (a.left + a.width / 2), y: curY + b.top + b.height / 2 - (a.top + a.height / 2), scale: (b.width / a.width) * cur }
    }

    tl = gsap.timeline({ onComplete: end })
    // lockup: tile slides left, wordmark rises in beside it
    tl.to(tile, { x: tileX, scale: k, duration: 0.8, ease: 'expo.inOut' }, 0)
      .to(letters, { yPercent: 0, duration: 0.75, ease: 'expo.out' }, 0.25)
      // to glass: wordmark drops away, tile centres and grows, the glass layer comes up
      .to(letters, { yPercent: -110, duration: 0.5, ease: 'expo.in' }, 1.3)
      .to(tile, { x: 0, scale: glassK, duration: 0.8, ease: 'expo.inOut' }, 1.45)
      .to(q('[data-glass]'), { attr: { opacity: 1 }, duration: 0.5, ease: 'power2.out' }, 1.6)
      .to(q('[data-glow]'), { opacity: 1, duration: 0.6 }, 1.6)
      // the F zooms inside the glass, smearing slightly as it moves
      .to(zoom, { scale: 2.7, svgOrigin: ZOOM_ORIGIN, duration: 1.1, ease: 'power3.inOut' }, 1.9)
      .to(disp, { attr: { scale: 14 }, duration: 0.55, ease: 'sine.inOut', yoyo: true, repeat: 1 }, 1.9)
      .to(turb, { attr: { baseFrequency: 0.024 }, duration: 1.1, ease: 'sine.inOut' }, 1.9)
      // pull back out, crisp; the glass clears to the flat logo
      .to(zoom, { scale: 1, svgOrigin: ZOOM_ORIGIN, duration: 0.55, ease: 'expo.inOut' }, 3.0)
      .add(() => liquid.removeAttribute('filter'), 3.0)
      .to(q('[data-glass]'), { attr: { opacity: 0 }, duration: 0.45, ease: 'power2.inOut' }, 3.1)
      .to(q('[data-glow]'), { opacity: 0, duration: 0.45 }, 3.1)
      .to(tile, { scale: glassK * 0.92, duration: 0.5, ease: 'power2.inOut' }, 3.0)
      // clear: the tile flies into the header logo and turns into it; the backdrop wipes upward
      .to(tile, { x: () => flip().x, y: () => flip().y, scale: () => flip().scale, duration: 0.7, ease: 'expo.inOut' }, 3.5)
      .to(q('[data-skip]'), { opacity: 0, duration: 0.2 }, 3.5)
      .to(q('[data-backdrop]'), { clipPath: 'inset(0% 0% 100% 0%)', duration: 0.7, ease: 'expo.inOut' }, 3.5)
      .add(() => finishIntro(), 3.8)
    }
    // measure the wordmark in its real font; the static tile is on screen meanwhile, so a short wait is invisible
    Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 400))]).then(build)

    // performance guard: if the zoom cannot hold about 40 fps, drop the smear and keep the motion
    let frames = 0
    let since = 0
    const guard = () => {
      if (!tl) return
      const time = tl.time()
      if (time < 1.9 || time > 3.0) return
      if (!since) since = performance.now()
      frames++
      const elapsed = performance.now() - since
      if (elapsed > 500 && frames / (elapsed / 1000) < 40) {
        liquid.removeAttribute('filter')
        gsap.ticker.remove(guard)
      }
    }
    gsap.ticker.add(guard)

    const skip = () => { finishIntro(); if (tl) tl.progress(1); else { cancelled = true; end() } }
    window.addEventListener('keydown', skip, { once: true })
    el.addEventListener('pointerdown', skip, { once: true })
    return () => {
      cancelled = true
      tl?.kill()
      gsap.ticker.remove(guard)
      window.removeEventListener('keydown', skip)
      end()
    }
  }, [show])

  if (!show) return null
  return (
    <div ref={root} aria-hidden className="fixed inset-0 z-[100] cursor-pointer select-none">
      <div data-backdrop className="absolute inset-0 bg-forest" style={{ clipPath: 'inset(0% 0% 0% 0%)' }} />
      <div className="absolute inset-0 grid place-items-center">
        {/* the wordmark: positioned from the screen centre, its letters rise through a mask */}
        <div data-word className="absolute left-1/2 top-1/2 overflow-hidden" style={{ fontSize: `calc(${TILE_SIZE} * 0.62)` }}>
          <span data-letters className="block font-bold uppercase leading-[0.9] tracking-[-0.04em] text-paper">Folia</span>
        </div>
        {/* one element is the tile, then the glass close-up, then the header logo */}
        <div data-tile className="relative will-change-transform" style={{ width: TILE_SIZE, height: TILE_SIZE }}>
          <span data-glow className="pointer-events-none absolute -inset-[18%] rounded-[34%] bg-white/10 opacity-0 blur-[40px]" />
          <LogoTile />
        </div>
      </div>
      <button type="button" data-skip tabIndex={-1} className="absolute bottom-6 right-6 rounded-full px-4 py-2 text-[13px] text-white/60 ring-1 ring-white/15 hover:text-white">
        Skip
      </button>
    </div>
  )
}
