import { Component, Suspense, useMemo, type ReactNode } from 'react'
import { lazyWithReload } from '@/lib/lazy'
import type { ScanMode } from '@/three/ScannerScene'
import { cn, prefersReducedMotion } from '@/lib/utils'

const ScannerScene = lazyWithReload(() => import('@/three/ScannerScene'))

function hasWebGL(): boolean {
  try {
    const c = document.createElement('canvas')
    return !!(c.getContext('webgl2') || c.getContext('webgl'))
  } catch {
    return false
  }
}

class GLBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

function StaticFallback({ color }: { color: string }) {
  return (
    <div className="relative h-full w-full overflow-hidden">
      <div className="absolute inset-0" style={{ background: `radial-gradient(closest-side at 45% 50%, ${color}33, transparent 75%)` }} />
      <div className="absolute left-1/2 top-1/2 h-[62%] aspect-[1/1.4] -translate-x-1/2 -translate-y-1/2 rounded-md border" style={{ borderColor: `${color}88`, background: `${color}0d` }}>
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="mx-[14%] mt-[9%] h-[3%] rounded-full bg-white/15" style={{ width: `${40 + ((i * 37) % 45)}%` }} />
        ))}
      </div>
    </div>
  )
}

export function ScannerVisual({ mode, decisionColor, className }: { mode: ScanMode; decisionColor?: string; className?: string }) {
  const use3d = useMemo(() => !prefersReducedMotion() && hasWebGL(), [])
  const color = decisionColor ?? '#9fde82'
  const fallback = <StaticFallback color={color} />
  return (
    <div className={cn('relative', className)}>
      {use3d ? (
        <GLBoundary fallback={fallback}>
          <Suspense fallback={fallback}>
            <ScannerScene mode={mode} decisionColor={decisionColor} />
          </Suspense>
        </GLBoundary>
      ) : (
        fallback
      )}
    </div>
  )
}
