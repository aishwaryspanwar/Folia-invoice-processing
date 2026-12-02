import { SearchX } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { buttonVariants } from '@/components/ui/button'

export function NotFoundPage() {
  const { pathname } = useLocation()
  return (
    <div className="glass mx-auto mt-10 max-w-lg p-10 text-center">
      <SearchX className="mx-auto size-10 text-ink-500" strokeWidth={1.5} />
      <h1 className="mt-4 text-[30px] font-medium tracking-tight">Page not found</h1>
      <p className="mt-2 text-[14px] text-ink-400">
        Nothing lives at <span className="font-mono text-ink-300 break-all">{pathname}</span>.
      </p>
      <div className="mt-6 flex justify-center gap-2">
        <Link to="/" className={buttonVariants({ variant: 'primary' })}>Process an invoice</Link>
        <Link to="/dashboard" className={buttonVariants({ variant: 'secondary' })}>Go to dashboard</Link>
      </div>
    </div>
  )
}
