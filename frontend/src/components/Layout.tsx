import { useQuery } from '@tanstack/react-query'
import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { api } from '@/lib/api'
import { isTyping, useParallaxAll, useScrollRevealAll } from '@/lib/motion'
import { CustomCursor } from './CustomCursor'
import { IntroOverlay } from './IntroOverlay'
import { FoliaLogoTile } from './Logo'
import { FoliageBackdrop } from './FoliageBackdrop'
import { PixelTitle } from './PixelTitle'
import { ScrambleLink } from './ScrambleLink'
import { jumpTo, useSmoothScroll } from '@/lib/smoothScroll'
import { cn, prefersReducedMotion } from '@/lib/utils'

const FOLIAGE_PAGES = ['/dashboard', '/review', '/ledger', '/policy']

// the browser tab: the page's name first, so tabs stay tellable apart when they are narrow
const TITLES: Record<string, string> = {
  '/': 'Folia | Invoice decisions you can explain',
  '/dashboard': 'Dashboard | Folia',
  '/review': 'Review queue | Folia',
  '/ledger': 'PO ledger | Folia',
  '/policy': 'Policy | Folia',
}

const NAV = [
  { to: '/', label: 'Process', end: true },
  { to: '/dashboard', label: 'Dashboard' },
  { to: '/review', label: 'Review' },
  { to: '/ledger', label: 'Ledger' },
  { to: '/policy', label: 'Policy' },
]

function QueueCount() {
  const { data } = useQuery({ queryKey: ['queue'], queryFn: api.queue, refetchInterval: 15_000 })
  const badge = useRef<HTMLSpanElement>(null)
  const seen = useRef<number | null>(null)
  const count = data?.length ?? 0
  // one small bounce whenever the number of invoices waiting changes (not on first load)
  useEffect(() => {
    if (seen.current !== null && seen.current !== count && badge.current && !prefersReducedMotion()) {
      gsap.fromTo(badge.current, { scale: 1.35 }, { scale: 1, duration: 0.3, ease: 'back.out(3)' })
    }
    seen.current = count
  }, [count])
  if (!count) return null
  return (
    <span ref={badge} className="absolute -right-0.5 -top-0.5 z-20 grid min-w-4 place-items-center rounded-full bg-review px-1 text-[10px] font-semibold leading-4 text-white tnum">
      {count}
    </span>
  )
}

/** The forest pill behind the active nav item; it slides to the new item on every route change. */
function useNavIndicator(nav: React.RefObject<HTMLElement | null>, marker: React.RefObject<HTMLSpanElement | null>, path: string) {
  const first = useRef(true)
  useLayoutEffect(() => {
    const place = (animate: boolean) => {
      const el = nav.current?.querySelector<HTMLElement>('a[aria-current="page"]')
      const m = marker.current
      if (!m) return
      if (!el) { gsap.to(m, { opacity: 0, duration: 0.15 }); return }
      const vars = { x: el.offsetLeft, y: el.offsetTop, width: el.offsetWidth, height: el.offsetHeight, opacity: 1 }
      if (animate && !prefersReducedMotion()) gsap.to(m, { ...vars, duration: 0.3, ease: 'power2.out', overwrite: 'auto' })
      else gsap.set(m, vars)
    }
    place(!first.current)
    first.current = false
    const ro = new ResizeObserver(() => place(false))
    if (nav.current) ro.observe(nav.current)
    return () => ro.disconnect()
  }, [nav, marker, path])
}

export function Layout() {
  const loc = useLocation()
  const navigate = useNavigate()
  const main = useRef<HTMLDivElement>(null)
  const header = useRef<HTMLElement>(null)
  const navRef = useRef<HTMLElement>(null)
  const marker = useRef<HTMLSpanElement>(null)
  useNavIndicator(navRef, marker, loc.pathname)
  // the header takes the light-on-dark style while a dark section (data-surface="dark") is behind it
  const [onDark, setOnDark] = useState(() => loc.pathname === '/')
  const [scrolled, setScrolled] = useState(false)
  useLayoutEffect(() => {
    let raf = 0
    const check = () => {
      raf = 0
      const y = (header.current?.offsetHeight ?? 64) / 2
      const dark = [...document.querySelectorAll<HTMLElement>('[data-surface="dark"]')].some((el) => {
        const r = el.getBoundingClientRect()
        return r.top <= y && r.bottom > y
      })
      setOnDark(dark)
      setScrolled(window.scrollY > 8)
    }
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(check) }
    check()
    // re-check after the route renders, and whenever the page scrolls or resizes
    const t = window.setTimeout(check, 60)
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    return () => { window.clearTimeout(t); window.removeEventListener('scroll', onScroll); window.removeEventListener('resize', onScroll); if (raf) cancelAnimationFrame(raf) }
  }, [loc.pathname])
  const onHero = onDark

  // publish the header's real height (it wraps to two rows on phones) as --header-h for the full-screen hero
  useEffect(() => {
    const el = header.current
    if (!el) return
    const set = () => {
      const root = document.documentElement
      root.style.setProperty('--header-h', `${el.offsetHeight}px`)
      // full-bleed (100vw) sections include the scrollbar's width; they pad their content by this much
      root.style.setProperty('--scrollbar-w', `${window.innerWidth - root.clientWidth}px`)
    }
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    ro.observe(document.body) // the page growing tall enough to need a scrollbar changes its width
    return () => ro.disconnect()
  }, [])
  useEffect(() => {
    // run pages set their own title (vendor and run number) once the run has loaded
    if (!loc.pathname.startsWith('/runs/')) document.title = TITLES[loc.pathname] ?? 'Page not found | Folia'
  }, [loc.pathname])
  useSmoothScroll()
  useScrollRevealAll(main)
  useParallaxAll(main)

  // Frequency of use: keys 1–5 jump between the pages people switch between all the time.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return
      const i = Number(e.key) - 1
      if (i >= 0 && i < NAV.length) navigate(NAV[i].to)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  // a new page always starts at the top (the router keeps the old scroll position otherwise)
  // ...unless the link points at a section (e.g. /#check); that page scrolls to it once its content has rendered
  useEffect(() => {
    if (loc.hash) return
    jumpTo(0)
  }, [loc.pathname, loc.hash])

  useGSAP(() => {
    if (prefersReducedMotion() || !main.current) return
    gsap.fromTo(main.current, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.4, ease: 'power3.out' })
  }, { dependencies: [loc.pathname.split('/')[1]] })

  return (
    <div className="min-h-screen overflow-x-clip">
      <IntroOverlay />
      <CustomCursor />
      {/* Dashboard, Review, Ledger and Policy sit on the foliage backdrop; their white cards keep every line readable */}
      {FOLIAGE_PAGES.includes(loc.pathname) && (
        <div aria-hidden className="pointer-events-none fixed inset-0 -z-10">
          <FoliageBackdrop className="inset-0" />
        </div>
      )}
      {/* On Process the lime nav floats over the hero's foliage backdrop (which runs up behind it); on every other
          page it floats on the light page, over a soft frosted backdrop once content scrolls under it. */}
      <header ref={header} className={cn('sticky top-0 z-40 py-3 transition-colors duration-300', !onHero ? 'bg-ink-950/75 backdrop-blur-xl' : scrolled && 'bg-forest/75 backdrop-blur-xl')}>
        {/* logo alone in the left corner; a compact lime pill of links centred (below md it drops to its own row) */}
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-4 gap-y-2.5 px-4 sm:px-6 md:grid md:grid-cols-[1fr_auto_1fr] lg:px-10">
          <NavLink to="/" className={cn('flex min-h-11 shrink-0 items-center gap-2.5 justify-self-start rounded-xl', onHero ? 'text-white' : 'text-forest')}>
            <FoliaLogoTile data-logo-tile tone={onHero ? 'light' : 'dark'} />
            <span className="font-display text-[19px] font-semibold tracking-tight">Folia</span>
          </NavLink>

          {/* text-only links; on very narrow phones the pill scrolls sideways rather than squeezing the labels */}
          <nav
            ref={navRef}
            className="relative flex w-full min-w-0 items-center gap-0.5 overflow-x-auto rounded-full bg-lime p-1 shadow-[0_1px_0_0_rgb(255_255_255/0.5)_inset,0_-2px_0_0_#8fd270_inset] [scrollbar-width:none] md:w-auto"
            aria-label="Main"
          >
            <span ref={marker} aria-hidden className="pointer-events-none absolute left-0 top-0 rounded-full bg-forest opacity-0" />
            {NAV.map(({ to, label, end }, i) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                title={`${label} (press ${i + 1})`}
                aria-keyshortcuts={String(i + 1)}
                className={({ isActive }) =>
                  cn(
                    'relative z-10 flex h-11 flex-1 shrink-0 items-center justify-center rounded-full px-2 text-[13px] font-medium transition-[color,background-color] duration-200 ease-out-cubic focus-visible:outline-forest sm:px-3 sm:text-[13.5px] md:h-10 md:flex-none lg:px-4',
                    isActive ? 'text-white' : 'text-forest/80 hover:bg-forest/10 hover:text-forest',
                  )
                }
              >
                {label}
                {to === '/review' && <QueueCount />}
              </NavLink>
            ))}
          </nav>
        </div>
      </header>
      <main ref={main} className="mx-auto max-w-[1440px] px-4 pb-20 pt-10 sm:px-6 lg:px-10">
        <Outlet />
      </main>
      <footer className="forest-surface on-forest px-4 py-12 sm:px-6 lg:px-10">
        <div data-parallax="0.12" className="mx-auto flex max-w-[1440px] flex-wrap items-start justify-between gap-8">
          <div className="max-w-sm">
            <div className="flex items-center gap-2.5">
              <FoliaLogoTile tone="light" />
              <span className="font-display text-[18px] font-semibold tracking-tight">Folia</span>
            </div>
            <p className="mt-4 text-[14px] leading-relaxed text-white/65">
              Invoice decisions you can explain.
            </p>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-12 gap-y-2.5 text-[14px] sm:grid-cols-3">
            {NAV.map(({ to, label }) => (
              <ScrambleLink key={to} to={to} label={label} className="self-start text-white/75" />
            ))}
          </nav>
        </div>
      </footer>
    </div>
  )
}

/** Dark pill eyebrow, then a headline whose last words are the serif-italic accent (Pixel Text Fill on load).
 * `onDark` is for pages over the foliage background: light text, lime accents. */
export function PageHeader({ eyebrow, title, muted, subtitle, label, actions, onDark }: {
  eyebrow?: string
  title: string
  muted?: string
  subtitle?: React.ReactNode
  label?: React.ReactNode
  actions?: React.ReactNode
  onDark?: boolean
}) {
  return (
    <div className={cn('mb-10 flex flex-wrap items-end justify-between gap-4', onDark && 'on-forest')}>
      <div data-parallax="-0.1">
        {eyebrow && <span className={cn('eyebrow mb-4', onDark && '!bg-lime !text-forest')}>{eyebrow}</span>}
        <PixelTitle title={title} accent={muted} onDark={onDark} className={cn('text-[40px] font-medium leading-[1.02] sm:text-[52px] lg:text-[60px]', onDark && 'text-white')} />
        {(subtitle || label) && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {subtitle && <p className={cn('text-[16px] leading-relaxed', onDark ? 'text-white/80' : 'text-ink-400')}>{subtitle}</p>}
            {label && <span className={cn('inline-flex items-center rounded-full px-2.5 py-0.5 text-[12px] font-medium', onDark ? 'bg-white/12 text-white/85 ring-1 ring-white/15' : 'bg-ink-800 text-ink-300')}>{label}</span>}
          </div>
        )}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  )
}
