import { useEffect, useRef } from 'react'
import { startFoliage } from '@/lib/foliageShader'
import { cn, prefersReducedMotion } from '@/lib/utils'

/**
 * Flowing out-of-focus foliage behind the landing hero: a small WebGL noise field in forest, moss and pine
 * (see lib/foliageShader.ts), a dark wash on the headline side for contrast, and a fine film grain.
 * If WebGL is unavailable, the CSS gradient on .foliage shows instead.
 */
export function FoliageBackdrop({ className }: { className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => (canvas.current ? startFoliage(canvas.current, prefersReducedMotion()) : undefined), [])
  return (
    <div aria-hidden data-surface="dark" className={cn('foliage pointer-events-none', className)}>
      <canvas ref={canvas} className="absolute inset-0 block h-full w-full" />
      <span className="foliage-shade" />
      <span className="foliage-grain" />
    </div>
  )
}
