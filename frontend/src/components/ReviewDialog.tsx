import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTrigger } from '@/components/ui/dialog'
import { api, ApiError } from '@/lib/api'
import { shake } from '@/lib/motion'
import type { QueueItem } from '@/lib/types'

type Action = 'approve' | 'reject' | 'override'

const COPY: Record<Action, { title: string; cta: string; variant: 'success' | 'danger' | 'warn'; hint: string; placeholder: string }> = {
  approve: {
    title: 'Approve this invoice',
    cta: 'Approve & consume PO balance',
    variant: 'success',
    hint: 'Approving books the invoice against the PO. Your reason is stored in the audit trail.',
    placeholder: 'e.g. Checked with the vendor and the delivery note; the amounts are right.',
  },
  reject: {
    title: 'Reject this invoice',
    cta: 'Reject invoice',
    variant: 'danger',
    hint: 'Rejected invoices never touch the PO balance. Tell the vendor why.',
    placeholder: 'e.g. Already paid under an earlier invoice; vendor told to stop resending.',
  },
  override: {
    title: 'Override the system decision',
    cta: 'Override & approve',
    variant: 'warn',
    hint: 'Overrides are exceptional and are flagged in the audit trail. Explain why policy should not apply.',
    placeholder: 'e.g. CFO approved a one-off payment by email; policy exception logged.',
  },
}

const MIN = 5
const MAX = 1000
/** Mirrors the server: whitespace runs count as one space, and spaces don't count toward the minimum. */
function reasonStats(raw: string) {
  const text = raw.split(/\s+/).filter(Boolean).join(' ')
  return { text, length: text.length, letters: text.replace(/ /g, '').length }
}

export function ReviewDialog({ invoiceId, action, trigger, onDone, beforeRemove }: {
  invoiceId: number
  action: Action
  trigger: React.ReactNode
  onDone?: () => void
  /** runs after the dialog closes and before the card leaves the queue, e.g. a collapse animation */
  beforeRemove?: () => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const qc = useQueryClient()
  const c = COPY[action]
  const field = useRef<HTMLTextAreaElement>(null)
  const [tried, setTried] = useState(false)
  const stats = reasonStats(reason)
  const tooShort = stats.letters < MIN
  const tooLong = stats.length > MAX
  const valid = !tooShort && !tooLong
  const [serverError, setServerError] = useState<string | null>(null)
  const m = useMutation({
    mutationFn: () => api.review(invoiceId, action, stats.text),
    onMutate: () => setServerError(null),
    onSuccess: async () => {
      toast.success(action === 'reject' ? 'Invoice rejected' : 'Invoice approved', { description: 'Logged to the audit trail.' })
      setOpen(false)
      setReason('')
      setTried(false)
      // the card folds away first, then leaves the queue (removing it earlier would unmount this dialog mid-close)
      await beforeRemove?.()
      qc.setQueryData<QueueItem[]>(['queue'], (prev) => prev?.filter((q) => q.invoice_id !== invoiceId))
      qc.invalidateQueries()
      onDone?.()
    },
    onError: (e: Error) => {
      // keep the dialog open with the reason intact, and say why right where the user is looking
      setServerError(e.message)
      if (field.current) shake(field.current)
      if (e instanceof ApiError && e.status === 409) {
        // someone already decided it elsewhere. Refreshing removes its card (and this dialog) from the
        // queue, so the explanation also goes in a toast that outlives the dialog.
        toast.info('Already decided elsewhere', { description: e.message })
        qc.invalidateQueries()
      }
    },
  })
  const message = serverError
    ? serverError
    : tooLong
      ? `Too long by ${(stats.length - MAX).toLocaleString('en-IN')} characters. Keep it to ${MAX.toLocaleString('en-IN')}.`
      : valid
        ? 'Ready'
        : tried
          ? `Add a reason first (at least ${MIN} characters, spaces don't count). It goes in the audit trail.`
          : `At least ${MIN} characters`
  const showError = !!serverError || tooLong || (tried && !valid)

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent title={c.title} description={c.hint}>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (valid) m.mutate()
            else if (field.current) {
              setTried(true)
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
            onChange={(e) => { setReason(e.target.value); setServerError(null) }}
            rows={4}
            placeholder={c.placeholder}
            className={`mt-2 w-full resize-none rounded-[20px] bg-ink-800 px-4 py-3.5 text-sm text-ink-100 ring-1 ring-ink-700 placeholder:text-ink-500 focus:outline-none focus:ring-2 ${showError ? 'ring-2 ring-bad/70 focus:ring-bad/70' : 'focus:ring-accent/60'}`}
          />
          <div className="mt-1.5 flex justify-between text-xs text-ink-500">
            <span className={showError ? 'font-medium text-bad' : ''} role={showError ? 'alert' : undefined}>{message}</span>
            <span className={tooLong ? 'shrink-0 pl-3 font-medium text-bad tnum' : 'shrink-0 pl-3 tnum'}>{stats.length.toLocaleString('en-IN')}/{MAX.toLocaleString('en-IN')}</span>
          </div>
          <div className="mt-5 flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button type="submit" variant={c.variant} disabled={m.isPending} aria-disabled={!valid} className={valid ? '' : 'opacity-50'}>
              {m.isPending ? 'Saving' : c.cta}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
