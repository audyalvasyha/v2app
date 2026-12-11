"use client"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"

/**
 * Panel SKR sebagian (barang diterima, ada karton retur). Hanya muncul
 * setelah driver mengetuk "Selesai + SKR".
 */
export function DriverSkrPanel({
  note,
  busy,
  onNote,
  onSubmit,
  onClose,
}: {
  note: string
  busy: boolean
  onNote: (value: string) => void
  onSubmit: () => void
  onClose: () => void
}) {
  return (
    <div className="mt-3 space-y-2.5 rounded-lg border border-amber-500/40 bg-amber-500/5 p-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[13px] font-semibold">Selesai dengan catatan SKR</p>
          <p className="text-[11px] text-muted-foreground">
            Barang diterima, tapi ada karton yang diretur.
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

      <Input
        value={note}
        onChange={(event) => onNote(event.target.value)}
        placeholder="Contoh: 2 karton retur, 1 dus penyok"
        maxLength={500}
        className="h-9 text-sm"
      />

      <div className="flex gap-2">
        <Button
          type="button"
          className="h-10 flex-1 text-sm"
          onClick={onSubmit}
          disabled={busy || note.trim().length < 3}
        >
          Simpan selesai + SKR
        </Button>
        <Button type="button" variant="ghost" className="h-10 text-sm" onClick={onClose}>
          Batal
        </Button>
      </div>
    </div>
  )
}
