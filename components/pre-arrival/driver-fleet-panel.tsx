"use client"

import { AlertTriangle, Truck } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { formatDateShort } from "@/lib/pre-arrival/format"
import {
  FLEET_JENIS_LABEL,
  type PreArrivalFleetEvent,
  type PreArrivalFleetJenis,
} from "@/lib/pre-arrival/types"
import { cn } from "@/lib/utils"

/**
 * Panel status armada (level FO / nopol). Dimuat terpisah karena hanya
 * dibuka saat driver mengetuk tombol di header.
 */

export interface FleetFoOption {
  freight_order: string
  tanggal: string
  sisa: number
}

export function DriverFleetPanel({
  fleet,
  date,
  openFoList,
  selectedFo,
  note,
  busy,
  onNote,
  onSelectFo,
  onStart,
  onEnd,
}: {
  fleet: PreArrivalFleetEvent[]
  date: string
  openFoList: FleetFoOption[]
  selectedFo: FleetFoOption | null
  note: string
  busy: boolean
  onNote: (value: string) => void
  onSelectFo: (key: string) => void
  onStart: (jenis: PreArrivalFleetJenis) => void
  onEnd: (event: PreArrivalFleetEvent) => void
}) {
  return (
    <div className="mt-2 space-y-2.5 rounded-lg border bg-muted/30 p-3">
      {fleet.length > 0 && (
        <div className="space-y-1.5">
          {fleet.map((event) => (
            <div
              key={event.id}
              className="flex items-start justify-between gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-2 py-1.5"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                  {FLEET_JENIS_LABEL[event.jenis]} · FO {event.freight_order}
                </p>
                <p className="text-[10px] leading-snug text-muted-foreground">
                  {event.tanggal !== date ? `${formatDateShort(event.tanggal)} · ` : ""}
                  {event.alasan || event.note || "Tanpa catatan"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onEnd(event)}
                disabled={busy}
                className="shrink-0 text-[11px] font-semibold text-foreground underline underline-offset-4 disabled:opacity-50"
              >
                {event.jenis === "menginap" ? "Lanjut jalan" : "Sudah beres"}
              </button>
            </div>
          ))}
        </div>
      )}

      {openFoList.length > 1 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Pilih FO">
          {openFoList.map((fo) => {
            const key = `${fo.tanggal}|${fo.freight_order}`
            const active = selectedFo?.freight_order === fo.freight_order && selectedFo?.tanggal === fo.tanggal
            return (
              <button
                key={key}
                type="button"
                aria-pressed={active}
                onClick={() => onSelectFo(key)}
                className={cn(
                  "h-7 rounded-md border px-2 text-[11px] font-medium transition-colors",
                  active
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted-foreground",
                )}
              >
                FO {fo.freight_order} · {fo.sisa} toko
              </button>
            )
          })}
        </div>
      )}

      <p className="text-[11px] leading-relaxed text-muted-foreground">
        Pakai ini kalau mobil rusak atau harus menginap. Semua sisa toko di FO ini ikut tertunda,
        tidak perlu klik satu-satu.
      </p>

      <Input
        value={note}
        onChange={(event) => onNote(event.target.value)}
        placeholder="Contoh: ban dalam pecah, tunggu tambal"
        maxLength={500}
        className="h-9 text-sm"
      />

      <div className="flex gap-2">
        <Button
          type="button"
          variant="outline"
          className="h-9 flex-1 text-xs"
          onClick={() => onStart("kendala_armada")}
          disabled={busy || !selectedFo}
        >
          <Truck className="h-3.5 w-3.5" />
          Kendala armada
        </Button>
        <Button
          type="button"
          variant="outline"
          className="h-9 flex-1 text-xs"
          onClick={() => onStart("menginap")}
          disabled={busy || !selectedFo}
        >
          <AlertTriangle className="h-3.5 w-3.5" />
          Mobil menginap
        </Button>
      </div>

      {selectedFo && (
        <p className="text-[10px] leading-snug text-muted-foreground">
          Berlaku untuk FO {selectedFo.freight_order} · {selectedFo.sisa} toko sisa.
        </p>
      )}
    </div>
  )
}
