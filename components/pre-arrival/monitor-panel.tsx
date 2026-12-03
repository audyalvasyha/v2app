"use client"

import { useEffect, useMemo, useState } from "react"
import { ChevronLeft, ChevronRight, Eye, RefreshCw, Search, ShieldCheck, XCircle } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { authHeaders, phoneLabel, readApiError } from "@/lib/pre-arrival/client"
import { formatDateShort } from "@/lib/pre-arrival/format"
import {
  TASK_STATUS_BADGE,
  TASK_STATUS_LABEL,
  type PreArrivalTaskRow,
  type PreArrivalTaskStatus,
  type PreArrivalTaskSummary,
} from "@/lib/pre-arrival/types"
import { cn } from "@/lib/utils"

interface MonitorPanelProps {
  token: string
  date: string
  onDateChange: (date: string) => void
  tasks: PreArrivalTaskRow[]
  summary: PreArrivalTaskSummary
  loading: boolean
  error: string | null
  onRefresh: () => void
}

type Filter = "all" | "review" | PreArrivalTaskStatus

const FILTERS: { value: Filter; label: string }[] = [
  { value: "all", label: "Semua status" },
  { value: "review", label: "Perlu verifikasi nama" },
  { value: "belum", label: TASK_STATUS_LABEL.belum },
  { value: "wa_dibuka", label: TASK_STATUS_LABEL.wa_dibuka },
  { value: "terkirim", label: TASK_STATUS_LABEL.terkirim },
  { value: "selesai", label: TASK_STATUS_LABEL.selesai },
  { value: "gagal", label: TASK_STATUS_LABEL.gagal },
  { value: "dibatalkan", label: TASK_STATUS_LABEL.dibatalkan },
]

function Metric({ label, value, tone }: { label: string; value: number; tone?: string }) {
  return (
    <div className={cn("rounded-lg border bg-card px-3 py-2", tone)}>
      <p className="text-base font-semibold tabular-nums">{value}</p>
      <p className="text-[10px] text-muted-foreground">{label}</p>
    </div>
  )
}

export function MonitorPanel({
  token,
  date,
  onDateChange,
  tasks,
  summary,
  loading,
  error,
  onRefresh,
}: MonitorPanelProps) {
  const [filter, setFilter] = useState<Filter>("all")
  const [busyId, setBusyId] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  // Reset ke halaman 1 setiap kriteria berubah agar tidak nyangkut di halaman kosong.
  useEffect(() => {
    setPage(1)
  }, [filter, query, date, pageSize, tasks.length])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return tasks.filter((task) => {
      if (filter === "review") {
        if (task.name_status !== "beda") return false
      } else if (filter !== "all" && task.status !== filter) {
        return false
      }
      if (!q) return true
      const haystack = [
        task.customer_name,
        task.customer_name_master,
        task.customer_id,
        task.nopol,
        task.driver_name ?? "",
        task.freight_order,
        task.no_delivery.join(" "),
        task.phone ?? "",
      ]
        .join(" ")
        .toLowerCase()
      return q.split(/\s+/).every((token) => haystack.includes(token))
    })
  }, [filter, query, tasks])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const paged = useMemo(
    () => filtered.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filtered, safePage, pageSize],
  )
  const rangeStart = filtered.length === 0 ? 0 : (safePage - 1) * pageSize + 1
  const rangeEnd = Math.min(safePage * pageSize, filtered.length)

  async function runAction(task: PreArrivalTaskRow, action: "use-master" | "cancel") {
    if (
      action === "cancel" &&
      !window.confirm(`Batalkan task ${task.customer_name} (${task.nopol})?`)
    ) {
      return
    }
    setBusyId(task.id)
    try {
      const response = await fetch(`/api/pre-arrival/tasks/${task.id}`, {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({ action }),
      })
      if (!response.ok) {
        toast.error(await readApiError(response, "Gagal memproses task."))
        return
      }
      toast.success(
        action === "use-master"
          ? "Nama master disetujui. Task muncul di HP driver."
          : "Task dibatalkan.",
      )
      onRefresh()
    } finally {
      setBusyId(null)
    }
  }

  async function viewProof(task: PreArrivalTaskRow) {
    if (!task.proof_path) return
    const popup = window.open("about:blank", "_blank")
    if (popup) popup.opener = null

    setBusyId(task.id)
    try {
      const response = await fetch(`/api/pre-arrival/tasks/${task.id}`, {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({ action: "proof-url" }),
      })
      const json = (await response.json().catch(() => null)) as {
        url?: string
        error?: string
      } | null
      if (!response.ok || !json?.url) {
        throw new Error(json?.error ?? "Gagal membuka bukti.")
      }
      if (popup) popup.location.href = json.url
      else window.open(json.url, "_blank")
    } catch (viewError) {
      popup?.close()
      toast.error(viewError instanceof Error ? viewError.message : "Gagal membuka bukti.")
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        <Metric label="Total task" value={summary.total} />
        <Metric label="Terkirim (bukti)" value={summary.terkirim} tone="border-sky-500/30 bg-sky-500/5" />
        <Metric label="Selesai" value={summary.selesai} tone="border-emerald-500/30 bg-emerald-500/5" />
        <Metric label="Gagal" value={summary.gagal} tone="border-destructive/30 bg-destructive/5" />
        <Metric
          label="Perlu verifikasi"
          value={summary.perlu_verifikasi}
          tone="border-amber-500/30 bg-amber-500/5"
        />
      </div>

      <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-2">
          <Input
            type="date"
            value={date}
            onChange={(event) => onDateChange(event.target.value)}
            className="h-9 w-40"
            aria-label="Tanggal monitor"
          />
          <span className="text-xs text-muted-foreground">{formatDateShort(date)}</span>
        </div>
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Cari toko / nopol / FO / DO…"
              aria-label="Cari baris monitor"
              className="h-9 w-full pl-8 sm:w-64"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={filter}
              onChange={(event) => setFilter(event.target.value as Filter)}
              className="h-9 rounded-md border bg-background px-2 text-sm"
              aria-label="Filter status"
            >
              {FILTERS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <select
              value={String(pageSize)}
              onChange={(event) => setPageSize(Number(event.target.value) || 20)}
              className="h-9 rounded-md border bg-background px-2 text-sm"
              aria-label="Baris per halaman"
            >
              {[10, 20, 50].map((size) => (
                <option key={size} value={size}>
                  {size}/hal
                </option>
              ))}
            </select>
            <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={onRefresh}>
              <RefreshCw className="h-4 w-4" /> Muat ulang
            </Button>
          </div>
        </div>
      </div>
      {!loading && filtered.length > 0 && (
        <p className="text-xs text-muted-foreground" role="status">
          Menampilkan {rangeStart}–{rangeEnd} dari {filtered.length} baris
          {query.trim() ? ` untuk “${query.trim()}”` : ""} · hal {safePage}/{totalPages}
        </p>
      )}

      {error && <p className="text-xs text-destructive">{error}</p>}

      {loading ? (
        <div className="space-y-2">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
      ) : filtered.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            {query.trim()
              ? `Tidak ada baris cocok untuk “${query.trim()}”.`
              : "Tidak ada task pada filter ini."}
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nopol / Driver</TableHead>
                  <TableHead>Toko</TableHead>
                  <TableHead>FO / DO</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>WA</TableHead>
                  <TableHead>Bukti</TableHead>
                  <TableHead>Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paged.map((task) => (
                  <TableRow
                    key={task.id}
                    className={cn(
                      task.name_status === "beda" && "bg-amber-500/5",
                      task.status === "dibatalkan" && "opacity-60",
                    )}
                  >
                    <TableCell>
                      <p className="font-mono text-xs font-medium">{task.nopol}</p>
                      <p className="text-[11px] text-muted-foreground">{task.driver_name || "—"}</p>
                    </TableCell>
                    <TableCell>
                      <p className="text-xs font-medium">{task.customer_name}</p>
                      {task.name_status === "beda" && (
                        <p className="text-[10px] text-amber-600 dark:text-amber-400">
                          Master: {task.customer_name_master}
                        </p>
                      )}
                      <p className="text-[10px] text-muted-foreground">ID {task.customer_id}</p>
                    </TableCell>
                    <TableCell>
                      <p className="text-xs">FO {task.freight_order}</p>
                      {task.no_delivery.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {task.no_delivery.map((delivery) => (
                            <Badge key={delivery} variant="outline" className="font-mono text-[10px]">
                              {delivery}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <Badge variant={TASK_STATUS_BADGE[task.status]}>
                        {TASK_STATUS_LABEL[task.status]}
                      </Badge>
                      {task.name_status === "beda" && (
                        <Badge variant="warning" className="mt-1">
                          Perlu verifikasi
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      <p className="text-xs">{phoneLabel(task.phone)}</p>
                      {task.phone_status !== "ok" && (
                        <Badge variant="destructive" className="mt-1">
                          Invalid
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell>
                      {task.proof_path ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="gap-1.5"
                          disabled={busyId === task.id}
                          onClick={() => void viewProof(task)}
                        >
                          <Eye className="h-4 w-4" /> Lihat
                        </Button>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        {task.name_status === "beda" && task.status !== "dibatalkan" && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="gap-1"
                            disabled={busyId === task.id}
                            onClick={() => void runAction(task, "use-master")}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" /> Gunakan master
                          </Button>
                        )}
                        {task.status !== "selesai" && task.status !== "dibatalkan" && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            className="gap-1 text-destructive"
                            disabled={busyId === task.id}
                            onClick={() => void runAction(task, "cancel")}
                          >
                            <XCircle className="h-3.5 w-3.5" /> Batalkan
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          <div className="flex flex-col gap-2 border-t px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs text-muted-foreground">
              {rangeStart}–{rangeEnd} dari {filtered.length}
            </p>
            <div className="flex items-center gap-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="gap-1"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                aria-label="Halaman sebelumnya"
              >
                <ChevronLeft className="h-4 w-4" /> Prev
              </Button>
              <span className="min-w-16 text-center text-xs tabular-nums">
                {safePage}/{totalPages}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="gap-1"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                aria-label="Halaman berikutnya"
              >
                Next <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  )
}
