"use client"

import { AlertTriangle } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  FAILURE_REASONS,
  FAILURE_REASON_LABEL,
  type PreArrivalFailureReason,
} from "@/lib/pre-arrival/types"
import { cn } from "@/lib/utils"

/**
 * Panel kendala level DO (toko batal dikirim / SKR sebagian). Dimuat
 * terpisah karena hanya dibuka saat driver mengetuk "Kendala".
 */
export function DriverFailPanel({
  canComplete,
  busy,
  reason,
  note,
  onReason,
  onNote,
  onSubmit,
  onClose,
  onOpenSkr,
}: {
  canComplete: boolean
  busy: boolean
  reason: PreArrivalFailureReason
  note: string
  onReason: (reason: PreArrivalFailureReason) => void
  onNote: (value: string) => void
  onSubmit: () => void
  onClose: () => void
  onOpenSkr: () => void
}) {
  return (
    <div className="mt-3 space-y-2.5 rounded-lg border bg-muted/30 p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[13px] font-semibold">Kendala di toko ini</p>
          <p className="text-[11px] text-muted-foreground">
            Level DO. Toko batal dikirim, atau barang retur sebagian (SKR).
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="shrink-0 text-[11px] text-muted-foreground underline underline-offset-4"
        >
          Tutup
        </button>
      </div>

      {canComplete ? (
        <Button
          type="button"
          variant="outline"
          className="h-9 w-full justify-start gap-2 border-amber-500/40 bg-amber-500/10 text-xs text-amber-700 dark:text-amber-400"
          onClick={() => {
            onClose()
            onOpenSkr()
          }}
          disabled={busy}
        >
          <AlertTriangle className="h-3.5 w-3.5" />
          SKR sebagian · barang diretur, toko tetap selesai
        </Button>
      ) : (
        <p className="rounded-md border border-border bg-background px-2.5 py-2 text-[10px] leading-snug text-muted-foreground">
          SKR sebagian bisa dicatat setelah bukti screenshot WhatsApp terkirim.
        </p>
      )}

      <p className="text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
        Atau toko batal dikirim
      </p>

      <div className="grid grid-cols-2 gap-1.5" role="group" aria-label="Alasan gagal">
        {FAILURE_REASONS.map((item) => {
          const active = reason === item
          return (
            <button
              key={item}
              type="button"
              aria-pressed={active}
              onClick={() => onReason(item)}
              className={cn(
                "h-9 rounded-md border px-2 text-xs font-medium transition-colors",
                active
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background text-muted-foreground hover:text-foreground",
              )}
            >
              {FAILURE_REASON_LABEL[item]}
            </button>
          )
        })}
      </div>

      <Input
        value={note}
        onChange={(event) => onNote(event.target.value)}
        placeholder="Catatan tambahan (opsional)"
        maxLength={500}
        className="h-9 text-sm"
      />

      <div className="flex gap-2">
        <Button type="button" className="h-10 flex-1 text-sm" onClick={onSubmit} disabled={busy}>
          Simpan kendala
        </Button>
        <Button type="button" variant="ghost" className="h-10 text-sm" onClick={onClose}>
          Batal
        </Button>
      </div>
    </div>
  )
}
