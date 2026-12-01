import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog'
import { api } from '@/lib/api'
import { shake } from '@/lib/motion'
import type { QueueItem } from '@/lib/types'

type Action = 'approve' | 'reject' | 'override'

const COPY: Record<Action, { title: string; cta: string; variant: 'success' | 'danger' | 'warn'; hint: string; placeholder: string }> = {
  approve: {
    title: 'Approve this invoice',
    cta: 'Approve & consume PO balance',
    variant: 'success',
    hint: 'Approving books the invoice against the PO. Your reason is stored in the audit trail.',
    placeholder: 'e.g. Called vendor on master-file number; bank change confirmed by their finance head.',
  },
  reject: {
    title: 'Reject this invoice',
    cta: 'Reject invoice',
    variant: 'danger',
    hint: 'Rejected invoices never touch the PO balance. Tell the vendor why.',
    placeholder: 'e.g. Duplicate of INV-2041, already paid on 24 Oct.',
  },
  override: {
    title: 'Override the system decision',
    cta: 'Override & approve',
    variant: 'warn',
    hint: 'Overrides are exceptional and are flagged in the audit trail. Explain why policy should not apply.',
    placeholder: 'e.g. Vendor approval pending in ERP; CFO approved one-off payment (email ref #4471).',
  },
}

export function ReviewDialog({ invoiceId, action, trigger, onDone }: {
  invoiceId: number
  action: Action
  trigger: React.ReactNode
  onDone?: () => void
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const qc = useQueryClient()
  const c = COPY[action]
  const field = useRef<HTMLTextAreaElement>(null)
  const m = useMutation({
    mutationFn: () => api.review(invoiceId, action, reason.trim()),
    // Doherty threshold: the queue reflects the decision instantly; the server confirms after.
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ['queue'] })
      const prev = qc.getQueryData<QueueItem[]>(['queue'])
      if (prev) qc.setQueryData<QueueItem[]>(['queue'], prev.filter((q) => q.invoice_id !== invoiceId))
      return { prev }
    },
    onSuccess: () => {
      toast.success(action === 'reject' ? 'Invoice rejected' : 'Invoice approved', { description: 'Logged to the audit trail.' })
      setOpen(false)
      setReason('')
      qc.invalidateQueries()
      onDone?.()
    },
    onError: (e: Error, _v, ctx) => {
      if (ctx?.prev) qc.setQueryData(['queue'], ctx.prev) // roll back the optimistic update
      toast.error('Could not record decision', { description: e.message })
    },
  })
  const valid = reason.trim().length >= 5

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent title={c.title} description={c.hint}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (valid) m.mutate()
            else if (field.current) {
              shake(field.current) // exaggeration: an unmistakable "not yet"
              field.current.focus()
            }
          }}
        >
          <label className="label" htmlFor="reason">Reason (required)</label>
          <textarea
            id="reason"
            ref={field}
            autoFocus
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={4}
            placeholder={c.placeholder}
            className="mt-2 w-full resize-none rounded-[20px] bg-white/[0.04] px-4 py-3.5 text-sm text-ink-100 ring-1 ring-white/[0.08] placeholder:text-ink-500 focus:outline-none focus:ring-2 focus:ring-accent/60"
          />
          <div className="mt-1.5 flex justify-between text-xs text-ink-500">
            <span>{valid ? 'Ready' : 'At least 5 characters'}</span>
            <span className="tnum">{reason.trim().length}/1000</span>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant={c.variant} disabled={m.isPending} aria-disabled={!valid} className={valid ? '' : 'opacity-50'}>
              {m.isPending ? 'Saving…' : c.cta}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
