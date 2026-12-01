import '@fontsource-variable/outfit'
import '@fontsource-variable/playfair-display/wght-italic.css'
import '@fontsource-variable/geist-mono'
import './index.css'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { toast, Toaster } from 'sonner'
import { Layout } from './components/Layout'
import { DashboardPage } from './pages/DashboardPage'
import { LedgerPage } from './pages/LedgerPage'
import { PolicyPage } from './pages/PolicyPage'
import { ProcessPage } from './pages/ProcessPage'
import { ReviewQueuePage } from './pages/ReviewQueuePage'
import { RunPage } from './pages/RunPage'
import { SuitePage } from './pages/SuitePage'

let lastErrorToast = 0
const qc = new QueryClient({
  defaultOptions: { queries: { staleTime: 2000, retry: 1, refetchOnWindowFocus: false } },
  queryCache: new QueryCache({
    onError: (e) => {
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
      { path: '/suite', element: <SuitePage /> },
      { path: '/policy', element: <PolicyPage /> },
      { path: '*', element: <ProcessPage /> },
    ],
  },
])

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={qc}>
      <RouterProvider router={router} />
      <Toaster theme="dark" position="bottom-right" richColors closeButton />
    </QueryClientProvider>
  </StrictMode>,
)
