"use client"

import { Fragment, useEffect, useMemo, useState } from "react"
import {
  CalendarDays,
  Eye,
  History,
  RefreshCw,
  RotateCcw,
  Search,
  SearchX,
  ShieldCheck,
  X,
  XCircle,
} from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationNext,
  PaginationPrevious,
} from "@/components/ui/pagination"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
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
import { formatDateTimeWib } from "@/lib/pre-arrival/format"
import {
  FAILURE_REASON_LABEL,
  FLEET_JENIS_LABEL,
  TASK_STATUS_BADGE,
  TASK_STATUS_LABEL,
  type PreArrivalFleetEvent,
  type PreArrivalTaskEvent,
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
  fleet?: PreArrivalFleetEvent[]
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

const PAGE_SIZES = [10, 20, 50]
const REOPENABLE_STATUSES = new Set<PreArrivalTaskStatus>(["selesai", "gagal", "dibatalkan"])

/**
 * Status tujuan saat task dibuka kembali, diturunkan dari bukti yang masih
 * tersimpan: bukti ada → terkirim, WA pernah dibuka → wa_dibuka, selain itu
 * kembali ke belum. Status tidak boleh loncat melewati bukti.
 */
function reopenTargetStatus(task: PreArrivalTaskRow): PreArrivalTaskStatus {
  if (task.proof_path) return "terkirim"
  if (task.wa_opened_at) return "wa_dibuka"
  return "belum"
}

function SummaryCell({
  label,
  value,
  dot,
}: {
  label: string
  value: number
  dot?: string
}) {
  return (
    <div className="bg-card px-3 py-2.5 sm:px-4">
      <p className="flex items-center gap-1.5 text-[11px] leading-none text-muted-foreground">
        {dot && <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", dot)} />}
        {label}
      </p>
      <p className="mt-1.5 text-lg font-semibold leading-none tabular-nums">{value}</p>
    </div>
  )
}

export function MonitorPanel({
  token,
  date,
  onDateChange,
  tasks,
  summary,
  fleet = [],
  loading,
  error,
  onRefresh,
}: MonitorPanelProps) {
  const [filter, setFilter] = useState<Filter>("all")
  const [busyId, setBusyId] = useState<string | null>(null)
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [reopenTask, setReopenTask] = useState<PreArrivalTaskRow | null>(null)
  const [reopenReason, setReopenReason] = useState("")
  const [reopening, setReopening] = useState(false)
  const [historyTask, setHistoryTask] = useState<PreArrivalTaskRow | null>(null)
  const [historyEvents, setHistoryEvents] = useState<PreArrivalTaskEvent[] | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)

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

  // Jumlah toko per driver untuk baris pemisah grup (dihitung dari hasil filter).
  const perDriver = useMemo(() => {
    const map = new Map<string, { total: number; selesai: number }>()
    for (const task of filtered) {
      const entry = map.get(task.nopol) ?? { total: 0, selesai: 0 }
      entry.total += 1
      if (task.status === "selesai") entry.selesai += 1
      map.set(task.nopol, entry)
    }
    return map
  }, [filtered])

  // Kendala armada berlaku per nopol, jadi cukup dikelompokkan per nopol
  // untuk ditampilkan di baris pemisah driver.
  const fleetByNopol = useMemo(() => {
    const map = new Map<string, PreArrivalFleetEvent[]>()
    for (const event of fleet) {
      const list = map.get(event.nopol) ?? []
      list.push(event)
      map.set(event.nopol, list)
    }
    return map
  }, [fleet])

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const safePage = Math.min(page, totalPages)
  const paged = useMemo(
    () => filtered.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filtered, safePage, pageSize],
  )
  const rangeStart = filtered.length === 0 ? 0 : (safePage - 1) * pageSize + 1
  const rangeEnd = Math.min(safePage * pageSize, filtered.length)
  const isFiltered = filter !== "all" || query.trim() !== ""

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
    } catch {
      toast.error("Tidak bisa menghubungi server.")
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

  function openReopen(task: PreArrivalTaskRow) {
    setReopenTask(task)
    setReopenReason("")
  }

  async function submitReopen() {
    if (!reopenTask) return
    const reason = reopenReason.trim()
    if (reason.length < 5) return

    setReopening(true)
    try {
      const response = await fetch(`/api/pre-arrival/tasks/${reopenTask.id}`, {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({ action: "reopen", reason }),
      })
      if (!response.ok) {
        toast.error(await readApiError(response, "Gagal membuka kembali task."))
        return
      }
      const json = (await response.json().catch(() => null)) as {
        to_status?: PreArrivalTaskStatus
      } | null
      toast.success(
        json?.to_status
          ? `Task dibuka kembali ke status “${TASK_STATUS_LABEL[json.to_status]}”.`
          : "Task dibuka kembali.",
      )
      setReopenTask(null)
      setReopenReason("")
      onRefresh()
    } catch {
      toast.error("Tidak bisa menghubungi server.")
    } finally {
      setReopening(false)
    }
  }

  async function openHistory(task: PreArrivalTaskRow) {
    setHistoryTask(task)
    setHistoryEvents(null)
    setHistoryError(null)
    try {
      const response = await fetch(`/api/pre-arrival/tasks/${task.id}`, {
        headers: authHeaders(token),
        cache: "no-store",
      })
      const json = (await response.json().catch(() => null)) as {
        events?: PreArrivalTaskEvent[]
        historyReady?: boolean
        error?: string
      } | null
      if (!response.ok) throw new Error(json?.error ?? "Gagal memuat riwayat.")
      if (json?.historyReady === false) {
        setHistoryEvents([])
        setHistoryError(
          "Riwayat koreksi belum aktif. Jalankan ulang supabase/sql/pre_arrival.sql.",
        )
        return
      }
      setHistoryEvents(json?.events ?? [])
    } catch (historyFailure) {
      setHistoryEvents([])
      setHistoryError(
        historyFailure instanceof Error ? historyFailure.message : "Gagal memuat riwayat.",
      )
    }
  }

  function resetFilters() {
    setQuery("")
    setFilter("all")
  }

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-xl border border-border/70 bg-border/60">
        {/* Satu strip ringkas; pemisah dibuat gap 1px, bukan border per sel. */}
        <div className="grid grid-cols-2 gap-px sm:grid-cols-3 lg:grid-cols-6">
          <SummaryCell label="Total task" value={summary.total} />
          <SummaryCell label="Belum dikabari" value={summary.belum} />
          <SummaryCell label="Bukti masuk" value={summary.terkirim} dot="bg-sky-500" />
          <SummaryCell label="Selesai" value={summary.selesai} dot="bg-emerald-500" />
          <SummaryCell label="Gagal" value={summary.gagal} dot="bg-destructive" />
          <SummaryCell
            label="Perlu verifikasi"
            value={summary.perlu_verifikasi}
            dot="bg-amber-500"
          />
        </div>
      </div>

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
          <span>{error}</span>
          <Button type="button" size="sm" variant="outline" className="h-7" onClick={onRefresh}>
            Coba lagi
          </Button>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-border/70 bg-card shadow-sm">
        {/* Toolbar menyatu dengan tabel: satu permukaan, bukan tumpukan kartu. */}
        <div className="flex flex-col gap-3 border-b border-border/60 p-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <label className="flex h-8 items-center gap-1.5 rounded-md border border-input bg-background px-2 text-xs text-muted-foreground focus-within:ring-2 focus-within:ring-ring/30">
              <CalendarDays className="h-3.5 w-3.5" aria-hidden />
              <input
                type="date"
                value={date}
                onChange={(event) => onDateChange(event.target.value)}
                aria-label="Tanggal monitor"
                className="w-[7.6rem] bg-transparent text-xs text-foreground outline-none"
              />
            </label>
            <div className="relative w-full sm:w-72">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Cari toko, nopol, FO, DO, driver…"
                aria-label="Cari baris monitor"
                className="h-8 pr-8 pl-8 text-xs"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Hapus pencarian"
                  className="absolute top-1/2 right-1.5 grid h-5 w-5 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Select value={filter} onValueChange={(value) => setFilter(value as Filter)}>
              <SelectTrigger className="h-8 w-[11.5rem] cursor-pointer text-xs" aria-label="Filter status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {FILTERS.map((option) => (
                  <SelectItem key={option.value} value={option.value} className="text-xs">
                    {option.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={String(pageSize)}
              onValueChange={(value) => setPageSize(Number(value) || 20)}
            >
              <SelectTrigger className="h-8 w-[6.5rem] cursor-pointer text-xs" aria-label="Baris per halaman">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {PAGE_SIZES.map((size) => (
                  <SelectItem key={size} value={String(size)} className="text-xs">
                    {size} baris
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-8 gap-1.5 text-xs"
              onClick={onRefresh}
            >
              <RefreshCw className="h-3.5 w-3.5" /> Muat ulang
            </Button>
          </div>
        </div>

        {loading ? (
          <div className="space-y-2 p-3">
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
            <Skeleton className="h-9 w-full" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
            <span className="grid h-9 w-9 place-items-center rounded-full bg-muted text-muted-foreground">
              <SearchX className="h-4 w-4" />
            </span>
            <p className="text-sm font-medium">
              {query.trim() ? "Tidak ada toko yang cocok" : "Belum ada task di filter ini"}
            </p>
            <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
              {query.trim()
                ? `Kata kunci “${query.trim()}” tidak menemukan baris pada tanggal ini.`
                : "Ganti filter status atau pilih tanggal lain."}
            </p>
            {isFiltered && (
              <Button type="button" size="sm" variant="outline" className="mt-1" onClick={resetFilters}>
                Reset filter
              </Button>
            )}
          </div>
        ) : (
          <>
            <Table>
              <TableHeader className="bg-muted/30">
                <TableRow className="border-b-border/60 hover:bg-transparent">
                  <TableHead className="h-9 px-3 text-xs">Toko</TableHead>
                  <TableHead className="h-9 px-3 text-xs">FO / DO</TableHead>
                  <TableHead className="h-9 px-3 text-xs">Status</TableHead>
                  <TableHead className="h-9 px-3 text-xs">WhatsApp</TableHead>
                  <TableHead className="h-9 px-3 text-xs">Bukti</TableHead>
                  <TableHead className="h-9 px-3 text-right text-xs">Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {paged.map((task, index) => {
                  const prev = index > 0 ? paged[index - 1]?.nopol : undefined
                  const isNewDriver = prev !== task.nopol
                  const group = perDriver.get(task.nopol)
                  return (
                    <Fragment key={task.id}>
                      {isNewDriver && (
                        // Nopol & driver cukup sekali per grup, bukan diulang tiap baris.
                        <TableRow className="hover:bg-transparent">
                          <TableCell colSpan={6} className="border-b-border/60 bg-muted/20 px-3 py-1.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <span className="font-mono text-[11px] font-semibold tracking-wide">
                                {task.nopol}
                              </span>
                              <span className="text-[11px] text-muted-foreground">
                                {task.driver_name || "Tanpa driver"}
                              </span>
                              <span className="text-[11px] text-muted-foreground/70">
                                {group?.total ?? 0} toko
                                {group && group.selesai > 0 ? ` · ${group.selesai} selesai` : ""}
                              </span>
                              {(fleetByNopol.get(task.nopol) ?? []).map((event) => (
                                <Badge
                                  key={event.id}
                                  variant={event.jenis === "menginap" ? "warning" : "destructive"}
                                  className="h-5 px-1.5 text-[10px]"
                                  title={event.note ?? undefined}
                                >
                                  {FLEET_JENIS_LABEL[event.jenis]}
                                  {event.alasan ? `: ${event.alasan}` : ""}
                                  {event.freight_order ? ` · FO ${event.freight_order}` : ""}
                                </Badge>
                              ))}
                            </div>
                          </TableCell>
                        </TableRow>
                      )}

                      <TableRow
                        className={cn(
                          "border-b-border/60",
                          task.name_status === "beda" && "bg-amber-500/[0.04] hover:bg-amber-500/[0.07]",
                          task.status === "dibatalkan" && "opacity-60",
                        )}
                      >
                        <TableCell className="px-3 py-2">
                          <p className="text-xs font-medium leading-tight">{task.customer_name}</p>
                          <p className="mt-0.5 text-[11px] leading-tight text-muted-foreground">
                            ID {task.customer_id}
                            {task.name_status === "beda" && (
                              <>
                                {" · master: "}
                                <span className="text-amber-700 dark:text-amber-400">
                                  {task.customer_name_master}
                                </span>
                              </>
                            )}
                          </p>
                        </TableCell>

                        <TableCell className="px-3 py-2">
                          <p className="font-mono text-[11px] leading-tight text-muted-foreground">
                            FO {task.freight_order}
                          </p>
                          {task.no_delivery.length > 0 && (
                            <div className="mt-1 flex flex-wrap items-center gap-1">
                              {task.no_delivery.slice(0, 2).map((delivery) => (
                                <span
                                  key={delivery}
                                  className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground"
                                >
                                  {delivery}
                                </span>
                              ))}
                              {task.no_delivery.length > 2 && (
                                <span className="text-[10px] text-muted-foreground">
                                  +{task.no_delivery.length - 2}
                                </span>
                              )}
                            </div>
                          )}
                        </TableCell>

                        <TableCell className="px-3 py-2">
                          <Badge variant={TASK_STATUS_BADGE[task.status]}>
                            {TASK_STATUS_LABEL[task.status]}
                          </Badge>
                          {task.status === "gagal" && task.failure_reason && (
                            <p className="mt-1 text-[10px] font-medium leading-tight text-destructive">
                              {FAILURE_REASON_LABEL[task.failure_reason]}
                            </p>
                          )}
                          {task.failure_note && (
                            <p className="mt-0.5 max-w-[14rem] text-[10px] leading-tight text-muted-foreground">
                              {task.failure_note}
                            </p>
                          )}
                          {task.skr_partial && (
                            <p className="mt-1 text-[10px] font-medium leading-tight text-amber-700 dark:text-amber-400">
                              SKR sebagian
                              {task.skr_note ? `: ${task.skr_note}` : ""}
                            </p>
                          )}
                        </TableCell>

                        <TableCell className="px-3 py-2">
                          <p className="text-[11px] tabular-nums">{phoneLabel(task.phone)}</p>
                          {task.phone_status !== "ok" && (
                            <p className="mt-0.5 text-[10px] font-medium text-destructive">
                              Nomor tidak valid
                            </p>
                          )}
                        </TableCell>

                        <TableCell className="px-3 py-2">
                          {task.proof_path ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="h-7 gap-1 px-2 text-xs"
                              disabled={busyId === task.id}
                              onClick={() => void viewProof(task)}
                            >
                              <Eye className="h-3.5 w-3.5" /> Lihat
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TableCell>

                        <TableCell className="px-3 py-2">
                          <div className="flex flex-wrap items-center justify-end gap-1">
                            {task.name_status === "beda" && task.status !== "dibatalkan" && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                className="h-7 gap-1 px-2 text-xs"
                                disabled={busyId === task.id}
                                onClick={() => void runAction(task, "use-master")}
                              >
                                <ShieldCheck className="h-3.5 w-3.5" /> Gunakan master
                              </Button>
                            )}
                            {REOPENABLE_STATUSES.has(task.status) && (
                              <>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="outline"
                                  className="h-7 gap-1 px-2 text-xs"
                                  disabled={busyId === task.id}
                                  onClick={() => openReopen(task)}
                                >
                                  <RotateCcw className="h-3.5 w-3.5" /> Buka kembali
                                </Button>
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="ghost"
                                  className="h-7 gap-1 px-2 text-xs text-muted-foreground"
                                  onClick={() => void openHistory(task)}
                                >
                                  <History className="h-3.5 w-3.5" /> Riwayat
                                </Button>
                              </>
                            )}
                            {task.status !== "selesai" && task.status !== "dibatalkan" && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 gap-1 px-2 text-xs text-destructive hover:text-destructive"
                                disabled={busyId === task.id}
                                onClick={() => void runAction(task, "cancel")}
                              >
                                <XCircle className="h-3.5 w-3.5" /> Batalkan
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    </Fragment>
                  )
                })}
              </TableBody>
            </Table>

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border/60 bg-muted/20 px-3 py-2">
              <p className="text-[11px] tabular-nums text-muted-foreground">
                Menampilkan{" "}
                <span className="font-medium text-foreground">
                  {rangeStart}–{rangeEnd}
                </span>{" "}
                dari {filtered.length} toko
                {query.trim() ? ` · “${query.trim()}”` : ""}
                {totalPages > 1 ? ` · halaman ${safePage} dari ${totalPages}` : ""}
              </p>
              <Pagination className="mx-0 w-auto justify-end">
                <PaginationContent>
                  <PaginationItem>
                    <PaginationPrevious
                      disabled={safePage <= 1}
                      onClick={() => setPage((current) => Math.max(1, current - 1))}
                    />
                  </PaginationItem>
                  <PaginationItem className="px-1 text-xs tabular-nums text-muted-foreground">
                    {safePage} / {totalPages}
                  </PaginationItem>
                  <PaginationItem>
                    <PaginationNext
                      disabled={safePage >= totalPages}
                      onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                    />
                  </PaginationItem>
                </PaginationContent>
              </Pagination>
            </div>
          </>
        )}
      </div>

      <Dialog
        open={reopenTask !== null}
        onOpenChange={(open) => {
          if (!open && !reopening) setReopenTask(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">Buka kembali task</DialogTitle>
            <DialogDescription className="text-xs">
              {reopenTask
                ? `${reopenTask.customer_name} · ${reopenTask.nopol} · FO ${reopenTask.freight_order}`
                : ""}
            </DialogDescription>
          </DialogHeader>

          {reopenTask && (
            <div className="space-y-3">
              <div className="rounded-md border bg-muted/40 px-3 py-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant={TASK_STATUS_BADGE[reopenTask.status]}>
                    {TASK_STATUS_LABEL[reopenTask.status]}
                  </Badge>
                  <span className="text-[11px] text-muted-foreground">menjadi</span>
                  <Badge variant={TASK_STATUS_BADGE[reopenTargetStatus(reopenTask)]}>
                    {TASK_STATUS_LABEL[reopenTargetStatus(reopenTask)]}
                  </Badge>
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-muted-foreground">
                  {reopenTask.proof_path
                    ? "Bukti masih tersimpan, jadi driver hanya perlu menandai selesai ulang."
                    : reopenTask.wa_opened_at
                      ? "WA sudah pernah dibuka; driver melanjutkan dari upload bukti."
                      : "Belum ada WA atau bukti, jadi driver mengulang dari langkah pertama."}
                </p>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="reopen-reason" className="text-xs">
                  Alasan koreksi <span className="text-destructive">*</span>
                </Label>
                <Textarea
                  id="reopen-reason"
                  value={reopenReason}
                  onChange={(event) => setReopenReason(event.target.value)}
                  rows={3}
                  maxLength={500}
                  placeholder="Contoh: driver salah ketuk selesai, toko belum dikunjungi."
                  className="text-sm"
                />
                <p className="text-[11px] text-muted-foreground">
                  Minimal 5 karakter. Tersimpan di riwayat beserta status lama dan baru.
                </p>
              </div>

              <DialogFooter>
                <DialogClose asChild>
                  <Button type="button" variant="outline" disabled={reopening}>
                    Batal
                  </Button>
                </DialogClose>
                <Button
                  type="button"
                  onClick={() => void submitReopen()}
                  disabled={reopening || reopenReason.trim().length < 5}
                >
                  {reopening ? "Menyimpan…" : "Buka kembali"}
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={historyTask !== null}
        onOpenChange={(open) => {
          if (!open) setHistoryTask(null)
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-base">Riwayat koreksi</DialogTitle>
            <DialogDescription className="text-xs">
              {historyTask
                ? `${historyTask.customer_name} · ${historyTask.nopol} · FO ${historyTask.freight_order}`
                : ""}
            </DialogDescription>
          </DialogHeader>

          {historyEvents === null ? (
            <div className="space-y-2">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : historyError ? (
            <p className="rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-xs leading-relaxed text-amber-700 dark:text-amber-400">
              {historyError}
            </p>
          ) : historyEvents.length === 0 ? (
            <p className="text-xs text-muted-foreground">
              Belum ada koreksi status untuk task ini.
            </p>
          ) : (
            <ol className="max-h-80 space-y-2 overflow-y-auto pr-1">
              {historyEvents.map((event) => (
                <li key={event.id} className="rounded-md border bg-muted/30 px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge
                      variant={TASK_STATUS_BADGE[event.from_status]}
                      className="h-5 px-1.5 text-[10px]"
                    >
                      {TASK_STATUS_LABEL[event.from_status]}
                    </Badge>
                    <span className="text-[11px] text-muted-foreground">→</span>
                    <Badge
                      variant={TASK_STATUS_BADGE[event.to_status]}
                      className="h-5 px-1.5 text-[10px]"
                    >
                      {TASK_STATUS_LABEL[event.to_status]}
                    </Badge>
                    <span className="ml-auto text-[10px] tabular-nums text-muted-foreground">
                      {formatDateTimeWib(event.created_at)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed">{event.reason}</p>
                  <p className="mt-0.5 text-[10px] text-muted-foreground">
                    {event.actor_email ?? "admin"}
                  </p>
                </li>
              ))}
            </ol>
          )}
        </DialogContent>
      </Dialog>
    </div>
  )
}
