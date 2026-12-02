import { useQuery } from '@tanstack/react-query'
import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { BookOpenCheck, Inbox, LayoutGrid, Leaf, ScrollText, Sparkles } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { api } from '@/lib/api'
import { isTyping } from '@/lib/motion'
import { cn, prefersReducedMotion } from '@/lib/utils'

const NAV = [
  { to: '/', label: 'Process', icon: Sparkles, end: true },
  { to: '/dashboard', label: 'Dashboard', icon: LayoutGrid },
  { to: '/review', label: 'Review', icon: Inbox },
  { to: '/ledger', label: 'Ledger', icon: BookOpenCheck },
  { to: '/policy', label: 'Policy', icon: ScrollText },
]

function ExtractorPill() {
  const { data } = useQuery({ queryKey: ['health'], queryFn: api.health, refetchInterval: 30_000 })
  const live = data && data.extractor !== 'fixture' && data.extractor !== 'none'
  return (
    <div
      className="hidden items-center gap-2 rounded-full bg-forest px-4 py-2 text-[12.5px] text-white/75 xl:flex"
      title={data ? `New uploads are read by ${live ? `${data.extractor} (${data.gemini_model})` : 'no live extractor — set GEMINI_API_KEY'}. The 9 demo invoices use saved readings so the demo never depends on a live API call.` : ''}
    >
      <span className={cn('size-1.5 rounded-full', !data ? 'bg-white/40' : live ? 'bg-lime' : 'bg-amber-300')} />
      Uploads <span className="font-medium text-white">{data ? (live ? data.extractor : 'offline') : '…'}</span>
      <span className="text-white/35">·</span> Demos <span className="font-medium text-white">saved</span>
    </div>
  )
}

function QueueCount() {
  const { data } = useQuery({ queryKey: ['queue'], queryFn: api.queue, refetchInterval: 15_000 })
  if (!data?.length) return null
  return (
    <span className="absolute -right-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-review px-1 text-[10px] font-semibold leading-4 text-white tnum">
      {data.length}
    </span>
  )
}

export function Layout() {
  const loc = useLocation()
  const navigate = useNavigate()
  const main = useRef<HTMLDivElement>(null)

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
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior })
  }, [loc.pathname, loc.hash])

  useGSAP(() => {
    if (prefersReducedMotion() || !main.current) return
    gsap.fromTo(main.current, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.4, ease: 'power3.out' })
  }, { dependencies: [loc.pathname.split('/')[1]] })

  return (
    <div className="min-h-screen overflow-x-clip">
      {/* forest band with the lime nav bar inside it; on Process the hero continues the band */}
      <header className="forest-surface sticky top-0 z-40 px-4 py-3 sm:px-6">
        <div className="mx-auto flex max-w-[1200px] items-center gap-3 rounded-[18px] bg-lime py-2 pl-3 pr-2 shadow-[0_1px_0_0_rgb(255_255_255/0.5)_inset,0_-2px_0_0_#8fd270_inset] sm:gap-4">
          <NavLink to="/" className="flex shrink-0 items-center gap-2 text-forest xl:min-w-[150px]">
            <span className="grid size-8 place-items-center rounded-[10px] bg-forest">
              <Leaf className="size-[17px] text-lime" strokeWidth={2} />
            </span>
            <span className="font-display text-[18px] font-semibold tracking-tight">Folia</span>
          </NavLink>

          <nav className="mx-auto flex min-w-0 items-center gap-0.5" aria-label="Main">
            {NAV.map(({ to, label, icon: Icon, end }, i) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                title={`${label} — press ${i + 1}`}
                aria-label={label}
                aria-keyshortcuts={String(i + 1)}
                className={({ isActive }) =>
                  cn(
                    'relative flex h-9 shrink-0 items-center gap-2 rounded-full px-3 text-[13.5px] font-medium transition-all duration-200 lg:px-3.5',
                    isActive ? 'chip-active' : 'text-forest/80 hover:bg-forest/10 hover:text-forest',
                  )
                }
              >
                <Icon className="size-4" />
                <span className="hidden lg:inline">{label}</span>
                {to === '/review' && <QueueCount />}
              </NavLink>
            ))}
          </nav>

          <div className="hidden min-w-[150px] justify-end xl:flex">
            <ExtractorPill />
          </div>
        </div>
      </header>
      <main ref={main} className="mx-auto max-w-[1440px] px-4 pb-20 pt-10 sm:px-6 lg:px-10">
        <Outlet />
      </main>
      <footer className="forest-surface on-forest px-4 py-12 sm:px-6 lg:px-10">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-start justify-between gap-8">
          <div className="max-w-sm">
            <div className="flex items-center gap-2">
              <span className="grid size-8 place-items-center rounded-[10px] bg-lime"><Leaf className="size-[17px] text-forest" strokeWidth={2} /></span>
              <span className="font-display text-[18px] font-semibold tracking-tight">Folia</span>
            </div>
            <p className="mt-4 text-[14px] leading-relaxed text-white/65">
              Invoice processing from PDF to decision. AI reads, verification checks, rules decide, and people handle anything uncertain.
            </p>
          </div>
          <nav aria-label="Footer" className="grid grid-cols-2 gap-x-12 gap-y-2.5 text-[14px] sm:grid-cols-3">
            {NAV.map(({ to, label }) => (
              <NavLink key={to} to={to} end={to === '/'} className="text-white/70 hover:text-lime">{label}</NavLink>
            ))}
          </nav>
        </div>
      </footer>
    </div>
  )
}

/** Dark pill eyebrow, then a headline whose last words are the serif-italic accent. */
export function PageHeader({ eyebrow, title, muted, subtitle, actions }: {
  eyebrow?: string
  title: string
  muted?: string
  subtitle?: React.ReactNode
  actions?: React.ReactNode
}) {
  return (
    <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <span className="eyebrow mb-4">{eyebrow}</span>}
        <h1 className="text-[40px] font-medium leading-[1.02] sm:text-[52px] lg:text-[60px]">
          {title}
          {muted && <span className="font-serif font-normal italic tracking-normal text-pine-deep"> {muted}</span>}
        </h1>
        {subtitle && <p className="mt-4 max-w-2xl text-[16px] leading-relaxed text-ink-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  )
}
