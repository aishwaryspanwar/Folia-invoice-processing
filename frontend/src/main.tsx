import '@fontsource-variable/google-sans'
import '@fontsource/instrument-serif/400-italic.css'
import '@fontsource-variable/geist-mono'
import './index.css'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, Navigate, RouterProvider } from 'react-router-dom'
import { toast, Toaster } from 'sonner'
import { Layout } from './components/Layout'
import { ApiError } from './lib/api'
import { clearReloadFlag, reloadForNewBuild } from './lib/lazy'
import { DashboardPage } from './pages/DashboardPage'
import { LedgerPage } from './pages/LedgerPage'
import { PolicyPage } from './pages/PolicyPage'
import { ProcessPage } from './pages/ProcessPage'
import { ReviewQueuePage } from './pages/ReviewQueuePage'
import { RunPage } from './pages/RunPage'
import { NotFoundPage } from './pages/NotFoundPage'

// a chunk preload failed (this tab predates the current build): reload once to get the new one
window.addEventListener('vite:preloadError', (e) => { if (reloadForNewBuild()) e.preventDefault() })
// the app loaded fine, so a later stale-chunk error may reload again
window.setTimeout(clearReloadFlag, 10_000)

let lastErrorToast = 0
const qc = new QueryClient({
  defaultOptions: { queries: { staleTime: 2000, retry: 1, refetchOnWindowFocus: true } },
  queryCache: new QueryCache({
    onError: (e) => {
      if (e instanceof ApiError && e.status === 404) return // pages render their own "not found" state
      if (Date.now() - lastErrorToast > 8000) {
        lastErrorToast = Date.now()
        toast.error('Lost contact with the server', { description: e.message })
      }
    },
  }),
  mutationCache: new MutationCache(),
})

const router = createBrowserRouter([
  {
    element: <Layout />,
    children: [
      { path: '/', element: <ProcessPage /> },
      { path: '/runs/:id', element: <RunPage /> },
      { path: '/dashboard', element: <DashboardPage /> },
      { path: '/review', element: <ReviewQueuePage /> },
      { path: '/ledger', element: <LedgerPage /> },
      // the scenario check now lives on the Process page; keep old links working
      { path: '/suite', element: <Navigate to={{ pathname: '/', hash: '#check' }} replace /> },
      { path: '/policy', element: <PolicyPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
      <Toaster theme="light" position="bottom-right" duration={4000} richColors closeButton />
    </QueryClientProvider>
  </StrictMode>,
)
