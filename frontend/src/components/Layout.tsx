import { useQuery } from '@tanstack/react-query'
import { useGSAP } from '@gsap/react'
import gsap from 'gsap'
import { BookOpenCheck, FlaskConical, Inbox, LayoutGrid, Leaf, ScrollText, Sparkles } from 'lucide-react'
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
  { to: '/suite', label: 'Scenarios', icon: FlaskConical },
  { to: '/policy', label: 'Policy', icon: ScrollText },
]

function ExtractorPill() {
  const { data } = useQuery({ queryKey: ['health'], queryFn: api.health, refetchInterval: 30_000 })
  const live = data && data.extractor !== 'fixture' && data.extractor !== 'none'
  return (
    <div
      className="hidden items-center gap-2 rounded-full bg-ink-850 px-4 py-2 text-[12.5px] text-ink-300 ring-1 ring-white/[0.06] lg:flex"
      title={data ? `Extractor chain head: ${data.extractor}. Demo PDFs use committed offline fixtures for stability.${data.gemini_configured ? ` Model: ${data.gemini_model}` : ''}` : ''}
    >
      <span className={cn('size-1.5 rounded-full', !data ? 'bg-ink-500' : live ? 'bg-ok' : 'bg-accent-soft')} />
      Extractor <span className="font-medium text-white">{data?.extractor ?? '…'}</span>
    </div>
  )
}

function QueueCount() {
  const { data } = useQuery({ queryKey: ['queue'], queryFn: api.queue, refetchInterval: 15_000 })
  if (!data?.length) return null
  return (
    <span className="absolute -right-0.5 -top-0.5 grid min-w-4 place-items-center rounded-full bg-review px-1 text-[10px] font-semibold leading-4 text-black tnum">
      {data.length}
    </span>
  )
}

export function Layout() {
  const loc = useLocation()
  const navigate = useNavigate()
  const main = useRef<HTMLDivElement>(null)

  // Frequency of use: keys 1–6 jump between the pages people switch between all the time.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isTyping(e)) return
      const i = Number(e.key) - 1
      if (i >= 0 && i < NAV.length) navigate(NAV[i].to)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [navigate])

  useGSAP(() => {
    if (prefersReducedMotion() || !main.current) return
    gsap.fromTo(main.current, { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.4, ease: 'power3.out' })
  }, { dependencies: [loc.pathname.split('/')[1]] })

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b border-white/[0.04] bg-black/80 py-3.5 backdrop-blur-xl">
        <div className="mx-auto flex max-w-[1520px] items-center gap-4 px-6">
          <NavLink to="/" className="flex min-w-[170px] items-center gap-2.5">
            <span className="grid size-9 place-items-center rounded-[12px] btn-glow">
              <Leaf className="size-[18px] text-white" strokeWidth={2} />
            </span>
            <span className="text-[18px] font-medium tracking-tight">Folia</span>
          </NavLink>

          {/* floating pill dock */}
          <nav className="mx-auto flex items-center gap-1 rounded-full bg-ink-850/95 p-1.5 ring-1 ring-white/[0.07] backdrop-blur-xl" aria-label="Main">
            {NAV.map(({ to, label, icon: Icon, end }, i) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                title={`${label} — press ${i + 1}`}
                aria-keyshortcuts={String(i + 1)}
                className={({ isActive }) =>
                  cn(
                    'relative flex h-10 items-center gap-2 rounded-full px-4 text-[13.5px] font-medium transition-all duration-200',
                    isActive ? 'btn-glow text-white' : 'text-ink-400 hover:bg-white/[0.06] hover:text-white',
                  )
                }
              >
                <Icon className="size-4" />
                <span className="hidden md:inline">{label}</span>
                {to === '/review' && <QueueCount />}
              </NavLink>
            ))}
          </nav>

          <div className="flex min-w-[170px] justify-end">
            <ExtractorPill />
          </div>
        </div>
      </header>
      <main ref={main} className="mx-auto max-w-[1520px] px-6 pb-16 pt-8">
        <Outlet />
      </main>
    </div>
  )
}

/** Two-tone title in the reference's style: first part white, second part soft grey, light weight. */
export function PageHeader({ title, muted, subtitle, actions }: {
  title: string
  muted?: string
  subtitle?: React.ReactNode
  actions?: React.ReactNode
}) {
  return (
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="text-[44px] font-light leading-[1.05] tracking-tight">
          {title}
          {muted && <span className="text-ink-500"> {muted}</span>}
        </h1>
        {subtitle && <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-ink-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  )
}
