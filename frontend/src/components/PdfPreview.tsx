import { ChevronLeft, ChevronRight, ExternalLink, FileText } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Document, Page, pdfjs } from 'react-pdf'
import 'react-pdf/dist/Page/AnnotationLayer.css'
import 'react-pdf/dist/Page/TextLayer.css'
import { Skeleton } from '@/components/ui/skeleton'

pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString()

export default function PdfPreview({ url, fileName }: { url: string; fileName: string }) {
  const wrap = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(360)
  const [pages, setPages] = useState(0)
  const [page, setPage] = useState(1)

  // Render the page at the box's width. The box reserves its scrollbar's space (scrollbar-gutter), so a
  // scrollbar appearing for a tall page can no longer narrow it, re-render the page, remove the scrollbar and
  // widen it again in a loop (the page visibly jittered). Tiny changes are ignored and a burst of resizes
  // (window drag, layout settling) re-renders once, after it stops.
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    let t = 0
    const measure = () => {
      const next = Math.max(240, Math.floor(el.clientWidth))
      setWidth((w) => (Math.abs(next - w) >= 2 ? next : w))
    }
    measure()
    const ro = new ResizeObserver(() => { window.clearTimeout(t); t = window.setTimeout(measure, 120) })
    ro.observe(el)
    return () => { ro.disconnect(); window.clearTimeout(t) }
  }, [])

  return (
    <div className="flex h-full flex-col">
      <div className="mb-3 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2 text-sm text-ink-300">
          <FileText className="size-4 shrink-0 text-ink-400" />
          <span className="truncate" title={fileName}>{fileName}</span>
        </div>
        <a href={url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-ink-400 hover:text-accent">
          Open <ExternalLink className="size-3" />
        </a>
      </div>
      <div ref={wrap} className="scrollbar-thin relative min-h-0 flex-1 overflow-auto rounded-[20px] bg-ink-800 ring-1 ring-ink-700 [scrollbar-gutter:stable]">
        <Document
          file={url}
          onLoadSuccess={({ numPages }) => setPages(numPages)}
          loading={<Skeleton className="aspect-[1/1.414] w-full rounded-xl" />}
          error={<div className="p-6 text-sm text-ink-400">Couldn't render this PDF preview.</div>}
        >
          <Page pageNumber={page} width={width} renderAnnotationLayer={false} renderTextLayer={false} />
        </Document>
      </div>
      {pages > 1 && (
        <div className="mt-2 flex items-center justify-center gap-3 text-xs text-ink-400">
          <button className="rounded p-1 hover:bg-ink-800 disabled:opacity-30" disabled={page <= 1} onClick={() => setPage((p) => p - 1)} aria-label="Previous page"><ChevronLeft className="size-4" /></button>
          <span className="tnum">{page} / {pages}</span>
          <button className="rounded p-1 hover:bg-ink-800 disabled:opacity-30" disabled={page >= pages} onClick={() => setPage((p) => p + 1)} aria-label="Next page"><ChevronRight className="size-4" /></button>
        </div>
      )}
    </div>
  )
}
