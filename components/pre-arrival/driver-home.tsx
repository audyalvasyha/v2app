"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  AlertTriangle,
  CalendarDays,
  Camera,
  Check,
  ChevronDown,
  LogOut,
  MapPin,
  MessageCircle,
  Search,
  Send,
  Store,
  Truck,
  X,
} from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useDriverBase } from "@/components/pre-arrival/driver-base"
import { usePageTitle } from "@/hooks/use-page-title"
import {
  FAILURE_REASONS,
  FAILURE_REASON_LABEL,
  FLEET_JENIS_LABEL,
  TASK_STATUS_BADGE,
  TASK_STATUS_LABEL,
  type DriverSessionInfo,
  type DriverTask,
  type PreArrivalFailureReason,
  type PreArrivalFleetEvent,
  type PreArrivalFleetJenis,
} from "@/lib/pre-arrival/types"
import { formatDateShort, todayWib } from "@/lib/pre-arrival/format"
import { cn } from "@/lib/utils"

interface TasksResponse {
  ok: true
  driver: DriverSessionInfo
  date: string
  tasks: DriverTask[]
  fleet?: PreArrivalFleetEvent[]
  fleetReady?: boolean
  skrReady?: boolean
}

const ACTION_HEADERS = { "Content-Type": "application/json" }

async function readError(response: Response, fallback: string): Promise<string> {
  const json = (await response.json().catch(() => null)) as {
    error?: unknown
  } | null
  return typeof json?.error === "string" ? json.error : fallback
}

function buildWhatsAppUrl(task: DriverTask, fallbackDriver: string | null): string {
  const driverName = task.driver_name || fallbackDriver || "driver"
  const documents =
    task.no_delivery.length > 0 ? ` dokumen [${task.no_delivery.join(", ")}]` : ""

  const lines = [
    `Halo, Bapak/Ibu pemilik ${task.customer_name}`,
    "",
    `Saya ${driverName}, Deliveryman Wings.`,
    `Pesanan Anda dengan FO ${task.freight_order}${documents} sedang dalam perjalanan. Mohon siapkan tempat dan penerima.`,
    "",
    "Ada pertanyaan? Balas pesan ini. Terima kasih telah menjadi pelanggan Wings!",
  ]
  return `https://wa.me/${task.phone}?text=${encodeURIComponent(lines.join("\n"))}`
}

/**
 * Screenshot WhatsApp biasanya besar (2–8 MB). Kompres ke JPEG ±1600 px
 * sebelum presign supaya upload di jaringan lapangan tetap cepat.
 */
async function compressProof(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) {
    throw new Error("File harus berupa gambar/screenshot.")
  }
  if (file.type === "image/heic" || file.type === "image/heif") {
    throw new Error("Gunakan screenshot JPG atau PNG.")
  }

  if (typeof createImageBitmap !== "function") {
    if (file.size > 5 * 1024 * 1024) throw new Error("Ukuran gambar maksimal 5 MB.")
    return file
  }

  const bitmap = await createImageBitmap(file)
  const maxSide = 1600
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.max(1, Math.round(bitmap.width * scale))
  canvas.height = Math.max(1, Math.round(bitmap.height * scale))
  const context = canvas.getContext("2d")
  if (!context) {
    bitmap.close()
    throw new Error("Gagal memproses gambar.")
  }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()

  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/jpeg", 0.82),
  )
  if (!blob) throw new Error("Gagal mengompres gambar.")
  if (blob.size > 5 * 1024 * 1024) throw new Error("Ukuran gambar masih di atas 5 MB.")
  return blob
}

function isFinished(task: DriverTask): boolean {
  return task.status === "selesai" || task.status === "gagal" || task.status === "dibatalkan"
}

/** Nomor urut kunjungan; fallback ke urutan tampil bila data kosong. */
function stepNumber(task: DriverTask, index: number): number {
  return Number.isFinite(task.urutan) && task.urutan > 0 ? task.urutan : index + 1
}

export function DriverHome() {
  usePageTitle("Midaa Driver")
  const router = useRouter()
  const base = useDriverBase()

  const dateInputRef = useRef<HTMLInputElement>(null)
  const [date, setDate] = useState(todayWib())
  const [driver, setDriver] = useState<DriverSessionInfo | null>(null)
  const [tasks, setTasks] = useState<DriverTask[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [uploadingId, setUploadingId] = useState<string | null>(null)
  const [failTaskId, setFailTaskId] = useState<string | null>(null)
  const [failReason, setFailReason] = useState<PreArrivalFailureReason>("toko_tutup")
  const [failNote, setFailNote] = useState("")
  const [query, setQuery] = useState("")
  // Kartu yang sedang dibuka. Default: toko pertama yang belum selesai,
  // supaya driver langsung melihat aksi berikutnya tanpa membuka apa pun.
  const [expandedId, setExpandedId] = useState<string | null>(null)
  // Status armada (level FO) dan panel SKR sebagian (level toko).
  const [fleet, setFleet] = useState<PreArrivalFleetEvent[]>([])
  const [fleetOpen, setFleetOpen] = useState(false)
  const [fleetNote, setFleetNote] = useState("")
  const [fleetBusy, setFleetBusy] = useState(false)
  const [fleetFoKey, setFleetFoKey] = useState<string | null>(null)
  const [skrTaskId, setSkrTaskId] = useState<string | null>(null)
  const [skrNote, setSkrNote] = useState("")

  const loadTasks = useCallback(
    async (showLoading = true) => {
      if (showLoading) setLoading(true)
      setError(null)
      try {
        const response = await fetch(`/api/driver/tasks?date=${encodeURIComponent(date)}`, {
          cache: "no-store",
        })
        if (response.status === 401) {
          router.replace(`${base}/login`)
          return
        }
        const json = (await response.json().catch(() => null)) as TasksResponse | null
        if (!response.ok || !json) {
          setError(await readError(response, "Gagal memuat tugas."))
          return
        }
        setDriver(json.driver)
        setTasks(json.tasks ?? [])
        setFleet(json.fleet ?? [])
      } catch {
        setError("Tidak bisa menghubungi server. Periksa sinyal lalu coba lagi.")
      } finally {
        setLoading(false)
      }
    },
    [base, date, router],
  )

  useEffect(() => {
    void loadTasks()
  }, [loadTasks])

  // Urutan kerja: toko yang belum tuntas di atas sesuai urutan kunjungan,
  // toko yang sudah selesai/gagal dikumpulkan di bawah.
  const openTasks = useMemo(
    () =>
      tasks
        .filter((task) => !isFinished(task))
        .sort((a, b) => a.urutan - b.urutan || a.customer_name.localeCompare(b.customer_name)),
    [tasks],
  )
  // “Sudah diproses” hanya selesai/gagal; toko yang dibatalkan admin punya
  // bagiannya sendiri supaya tidak tampil dua kali.
  const doneTasks = useMemo(
    () =>
      tasks
        .filter((task) => task.status === "selesai" || task.status === "gagal")
        .sort((a, b) => a.urutan - b.urutan || a.customer_name.localeCompare(b.customer_name)),
    [tasks],
  )

  const filteredOpen = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return openTasks
    return openTasks.filter((task) =>
      [task.customer_name, task.freight_order, task.no_delivery.join(" ")]
        .join(" ")
        .toLowerCase()
        .includes(q),
    )
  }, [openTasks, query])

  const filteredDone = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return doneTasks
    return doneTasks.filter((task) =>
      [task.customer_name, task.freight_order, task.no_delivery.join(" ")]
        .join(" ")
        .toLowerCase()
        .includes(q),
    )
  }, [doneTasks, query])

  const cancelledTasks = useMemo(
    () =>
      tasks
        .filter((task) => task.status === "dibatalkan")
        .sort((a, b) => a.urutan - b.urutan || a.customer_name.localeCompare(b.customer_name)),
    [tasks],
  )

  const filteredCancelled = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return cancelledTasks
    return cancelledTasks.filter((task) =>
      [task.customer_name, task.freight_order, task.no_delivery.join(" ")]
        .join(" ")
        .toLowerCase()
        .includes(q),
    )
  }, [cancelledTasks, query])

  // Jaga agar kartu aktif tetap yang terbuka saat daftar berubah (mis. setelah
  // upload bukti, toko itu pindah ke bagian bawah dan toko berikutnya terbuka).
  useEffect(() => {
    setExpandedId((current) => {
      if (current && openTasks.some((task) => task.id === current)) return current
      return openTasks[0]?.id ?? null
    })
  }, [openTasks])

  // Hasil pencarian tunggal langsung dibuka agar tidak perlu ketuk dua kali.
  const autoExpandId = query.trim() && filteredOpen.length === 1 ? filteredOpen[0].id : null

  // Toko yang dibatalkan admin tidak dihitung sebagai beban kunjungan,
  // tetapi tetap ditampilkan terpisah supaya driver tidak berangkat.
  const counts = useMemo(() => {
    let done = 0
    let failed = 0
    let cancelled = 0
    for (const task of tasks) {
      if (task.status === "selesai") done++
      else if (task.status === "gagal") failed++
      else if (task.status === "dibatalkan") cancelled++
    }
    const active = tasks.length - cancelled
    return { total: active, done, failed, cancelled, open: active - done - failed }
  }, [tasks])

  const progressPct = counts.total === 0 ? 0 : Math.round((counts.done / counts.total) * 100)
  const isToday = date === todayWib()

  // FO yang masih punya sisa toko. Status armada berlaku per FO, jadi driver
  // memilih FO-nya kalau hari itu memegang lebih dari satu FO.
  const openFoList = useMemo(() => {
    const map = new Map<string, { freight_order: string; tanggal: string; sisa: number }>()
    for (const task of openTasks) {
      const key = `${task.tanggal}|${task.freight_order}`
      const entry = map.get(key) ?? {
        freight_order: task.freight_order,
        tanggal: task.tanggal,
        sisa: 0,
      }
      entry.sisa += 1
      map.set(key, entry)
    }
    return [...map.values()]
  }, [openTasks])

  const selectedFo =
    openFoList.find((fo) => `${fo.tanggal}|${fo.freight_order}` === fleetFoKey) ??
    openFoList[0] ??
    null

  // Ringkasan status armada per FO, ditempel di kartu toko FO tersebut.
  const fleetByFo = useMemo(() => {
    const map = new Map<string, string>()
    for (const event of fleet) {
      const key = `${event.tanggal}|${event.freight_order}`
      const label = FLEET_JENIS_LABEL[event.jenis]
      map.set(key, map.has(key) ? `${map.get(key)} + ${label}` : label)
    }
    return map
  }, [fleet])

  function openDatePicker() {
    const input = dateInputRef.current
    if (!input) return
    if (typeof input.showPicker === "function") {
      try {
        input.showPicker()
        return
      } catch {
        // Fallback untuk browser yang menolak showPicker.
      }
    }
    input.focus()
    input.click()
  }

  async function handleLogout() {
    await fetch("/api/driver/logout", { method: "POST" }).catch(() => undefined)
    router.replace(`${base}/login`)
    router.refresh()
  }

  async function handleWa(task: DriverTask) {
    if (!task.phone || task.phone_status !== "ok") {
      toast.error("Nomor WA toko belum valid. Hubungi admin.")
      return
    }
    setBusyId(task.id)
    try {
      if (task.status === "belum") {
        await fetch(`/api/driver/tasks/${task.id}/action`, {
          method: "POST",
          headers: ACTION_HEADERS,
          body: JSON.stringify({ action: "wa-opened" }),
          keepalive: true,
        }).catch(() => undefined)
      }
    } finally {
      setBusyId(null)
    }
    window.location.href = buildWhatsAppUrl(task, driver?.nama ?? null)
  }

  async function handleUpload(task: DriverTask, file: File | undefined) {
    if (!file) return
    setUploadingId(task.id)
    try {
      const blob = await compressProof(file)
      const presignResponse = await fetch(`/api/driver/tasks/${task.id}/action`, {
        method: "POST",
        headers: ACTION_HEADERS,
        body: JSON.stringify({
          action: "proof-url",
          contentType: blob.type,
          size: blob.size,
        }),
      })
      if (!presignResponse.ok) {
        throw new Error(await readError(presignResponse, "Gagal menyiapkan upload bukti."))
      }
      const presign = (await presignResponse.json()) as {
        uploadUrl: string
        path: string
        headers?: Record<string, string>
      }

      const uploadResponse = await fetch(presign.uploadUrl, {
        method: "PUT",
        headers: presign.headers ?? { "Content-Type": blob.type },
        body: blob,
      })
      if (!uploadResponse.ok) throw new Error("Upload ke R2 gagal. Coba lagi.")

      const confirmResponse = await fetch(`/api/driver/tasks/${task.id}/action`, {
        method: "POST",
        headers: ACTION_HEADERS,
        body: JSON.stringify({ action: "proof-confirm", path: presign.path }),
      })
      if (!confirmResponse.ok) {
        throw new Error(await readError(confirmResponse, "Bukti gagal dikonfirmasi."))
      }

      toast.success("Bukti terupload. Tandai selesai setelah bongkar muat.")
      await loadTasks(false)
    } catch (uploadError) {
      toast.error(uploadError instanceof Error ? uploadError.message : "Upload bukti gagal.")
    } finally {
      setUploadingId(null)
    }
  }

  async function handleComplete(task: DriverTask, skr?: { note: string }) {
    setBusyId(task.id)
    try {
      const response = await fetch(`/api/driver/tasks/${task.id}/action`, {
        method: "POST",
        headers: ACTION_HEADERS,
        body: JSON.stringify({
          action: "complete",
          skrPartial: Boolean(skr),
          skrNote: skr?.note ?? "",
        }),
      })
      if (!response.ok) {
        toast.error(await readError(response, "Gagal menandai selesai."))
        return
      }
      toast.success(
        skr
          ? `${task.customer_name} selesai dengan catatan SKR.`
          : `${task.customer_name} ditandai selesai.`,
      )
      setSkrTaskId(null)
      setSkrNote("")
      await loadTasks(false)
    } catch {
      toast.error("Tidak bisa menghubungi server. Coba lagi.")
    } finally {
      setBusyId(null)
    }
  }

  function openSkr(task: DriverTask) {
    setSkrTaskId(task.id)
    setSkrNote("")
  }

  async function submitSkr() {
    const task = tasks.find((item) => item.id === skrTaskId)
    if (!task) return
    const note = skrNote.trim()
    if (note.length < 3) {
      toast.error("Isi catatan SKR dulu, misal: 2 karton retur.")
      return
    }
    await handleComplete(task, { note })
  }

  async function sendFleet(payload: Record<string, unknown>): Promise<boolean> {
    setFleetBusy(true)
    try {
      const response = await fetch("/api/driver/fleet", {
        method: "POST",
        headers: ACTION_HEADERS,
        body: JSON.stringify(payload),
      })
      if (!response.ok) {
        toast.error(await readError(response, "Gagal menyimpan status armada."))
        return false
      }
      await loadTasks(false)
      return true
    } catch {
      toast.error("Tidak bisa menghubungi server. Coba lagi.")
      return false
    } finally {
      setFleetBusy(false)
    }
  }

  async function startFleet(jenis: PreArrivalFleetJenis) {
    if (!selectedFo) return
    if (jenis === "kendala_armada" && fleetNote.trim().length < 3) {
      toast.error("Tulis kendalanya dulu, misal: ban dalam pecah.")
      return
    }
    const ok = await sendFleet({
      action: "start",
      freight_order: selectedFo.freight_order,
      tanggal: selectedFo.tanggal,
      jenis,
      note: fleetNote.trim(),
    })
    if (!ok) return
    setFleetNote("")
    toast.success(
      jenis === "menginap"
        ? "Armada ditandai menginap. Sisa toko lanjut besok."
        : "Kendala armada tersimpan. Sisa toko ditandai tertunda.",
    )
  }

  async function endFleet(event: PreArrivalFleetEvent) {
    const ok = await sendFleet({ action: "end", id: event.id })
    if (ok) toast.success("Status armada ditutup. Sisa toko aktif lagi.")
  }

  function openFail(task: DriverTask) {
    setFailTaskId(task.id)
    setFailReason("toko_tutup")
    setFailNote("")
  }

  async function submitFail() {
    if (!failTaskId) return
    setBusyId(failTaskId)
    try {
      const response = await fetch(`/api/driver/tasks/${failTaskId}/action`, {
        method: "POST",
        headers: ACTION_HEADERS,
        body: JSON.stringify({
          action: "fail",
          reason: failReason,
          note: failNote,
        }),
      })
      if (!response.ok) {
        toast.error(await readError(response, "Gagal menyimpan alasan."))
        return
      }
      toast.success("Tugas ditandai gagal.")
      setFailTaskId(null)
      await loadTasks(false)
    } catch {
      toast.error("Tidak bisa menghubungi server. Coba lagi.")
    } finally {
      setBusyId(null)
    }
  }

  const initial = (driver?.nama ?? "D").trim().charAt(0).toUpperCase() || "D"

  return (
    <div
      className="min-h-[100dvh] bg-background"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 2rem)" }}
    >
      <header className="sticky top-0 z-20 border-b bg-card pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-[480px] items-center gap-3 px-4 pt-3 pb-2">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground">
            {initial}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold leading-tight">
              {driver?.nama ?? "Memuat…"}
            </p>
            <p className="truncate text-xs text-muted-foreground">{driver?.nopol ?? "—"}</p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => void handleLogout()}
            title="Keluar"
            aria-label="Keluar"
          >
            <LogOut className="h-4 w-4" />
          </Button>
        </div>

        <div className="mx-auto max-w-[480px] px-4 pb-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              {loading ? "Memuat tugas…" : `${counts.done} dari ${counts.total} toko selesai`}
            </p>
            <div className="relative shrink-0">
              <button
                type="button"
                onClick={openDatePicker}
                className={cn(
                  "inline-flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs font-medium",
                  isToday
                    ? "border-border bg-muted/60 text-muted-foreground"
                    : "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400",
                )}
                aria-label={`Tanggal tugas: ${formatDateShort(date)}. Ketuk untuk ganti hari.`}
              >
                <CalendarDays className="h-3.5 w-3.5" />
                {isToday ? "Hari ini" : formatDateShort(date)}
              </button>
              <input
                ref={dateInputRef}
                type="date"
                value={date}
                onChange={(event) => {
                  if (event.target.value) setDate(event.target.value)
                }}
                tabIndex={-1}
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
              />
            </div>
          </div>

          {!loading && counts.total > 0 && (
            <div
              className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-foreground/10"
              role="progressbar"
              aria-valuenow={progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${counts.done} dari ${counts.total} toko selesai`}
            >
              <div
                className="h-full rounded-full bg-primary transition-all"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          )}

          {/* Status armada: satu tombol untuk seluruh sisa toko di FO ini. */}
          {!loading && !error && (openFoList.length > 0 || fleet.length > 0) && (
            <div className="mt-2">
              <button
                type="button"
                onClick={() => setFleetOpen((value) => !value)}
                aria-expanded={fleetOpen}
                className={cn(
                  "flex h-8 w-full items-center justify-between gap-2 rounded-md border px-2 text-xs font-medium",
                  fleet.length > 0
                    ? "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-400"
                    : "border-border bg-muted/40 text-muted-foreground",
                )}
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <Truck className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">
                    {fleet.length > 0
                      ? `Armada: ${fleet
                          .map((event) => FLEET_JENIS_LABEL[event.jenis])
                          .join(" + ")}`
                      : "Status armada · normal"}
                  </span>
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className={cn(
                    "h-3.5 w-3.5 shrink-0 transition-transform",
                    fleetOpen && "rotate-180",
                  )}
                />
              </button>

              {fleetOpen && (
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
                            onClick={() => void endFleet(event)}
                            disabled={fleetBusy}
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
                        const active =
                          selectedFo?.freight_order === fo.freight_order &&
                          selectedFo?.tanggal === fo.tanggal
                        return (
                          <button
                            key={key}
                            type="button"
                            aria-pressed={active}
                            onClick={() => setFleetFoKey(key)}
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
                    Pakai ini kalau mobil rusak atau harus menginap. Semua sisa toko di FO ini ikut
                    tertunda, tidak perlu klik satu-satu.
                  </p>

                  <Input
                    value={fleetNote}
                    onChange={(event) => setFleetNote(event.target.value)}
                    placeholder="Contoh: ban dalam pecah, tunggu tambal"
                    maxLength={500}
                    className="h-9 text-sm"
                  />

                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      className="h-9 flex-1 text-xs"
                      onClick={() => void startFleet("kendala_armada")}
                      disabled={fleetBusy || !selectedFo}
                    >
                      <Truck className="h-3.5 w-3.5" />
                      Kendala armada
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      className="h-9 flex-1 text-xs"
                      onClick={() => void startFleet("menginap")}
                      disabled={fleetBusy || !selectedFo}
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
              )}
            </div>
          )}

          {/* Pencarian menempel di header: daftar panjang tetap bisa dicari
              tanpa menggeser ke atas dulu. */}
          {!loading && !error && tasks.length > 6 && (
            <div className="relative mt-2">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Cari toko, FO, atau DO…"
                aria-label="Cari toko hari ini"
                inputMode="search"
                autoCorrect="off"
                className="h-10 pr-9 pl-9 text-sm"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Hapus pencarian"
                  className="absolute top-1/2 right-2 grid h-6 w-6 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          )}

          {!isToday && (
            <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2.5 py-1.5">
              <p className="text-[11px] leading-tight text-amber-700 dark:text-amber-400">
                Sedang melihat tugas {formatDateShort(date)}, bukan hari ini.
              </p>
              <button
                type="button"
                onClick={() => setDate(todayWib())}
                className="shrink-0 text-[11px] font-semibold text-foreground underline underline-offset-4"
              >
                Hari ini
              </button>
            </div>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-[480px] space-y-4 px-4 py-4">
        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-32 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
            <Skeleton className="h-24 w-full rounded-xl" />
          </div>
        ) : error ? (
          <Card>
            <CardContent className="space-y-3 py-6">
              <p className="text-sm">{error}</p>
              <Button type="button" variant="outline" className="h-10" onClick={() => void loadTasks()}>
                Coba lagi
              </Button>
            </CardContent>
          </Card>
        ) : tasks.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center py-10 text-center">
              <Store className="mb-2 h-6 w-6 text-muted-foreground" />
              <p className="text-sm font-medium">Belum ada tugas untuk tanggal ini</p>
              <p className="mt-1 max-w-60 text-xs leading-relaxed text-muted-foreground">
                Hubungi admin kalau daftar toko hari ini belum masuk.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-4 h-9"
                onClick={() => void loadTasks()}
              >
                Muat ulang
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            {filteredCancelled.length > 0 && (
              <section className="space-y-2" aria-label="Toko yang dibatalkan admin">
                <div className="flex items-baseline justify-between gap-2 px-0.5">
                  <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Tidak perlu dikunjungi
                  </h2>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {filteredCancelled.length} toko
                  </p>
                </div>
                <ul className="divide-y overflow-hidden rounded-xl border border-dashed bg-muted/30">
                  {filteredCancelled.map((task, index) => (
                    <li key={task.id} className="flex items-center gap-2.5 px-3 py-2.5">
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded bg-background text-[10px] font-semibold tabular-nums text-muted-foreground">
                        {stepNumber(task, index)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-muted-foreground">
                          {task.customer_name}
                        </p>
                        <p className="text-[10px] text-muted-foreground">FO {task.freight_order}</p>
                      </div>
                      <Badge variant="secondary" className="h-5 shrink-0 px-2 text-[10px]">
                        Dibatalkan admin
                      </Badge>
                    </li>
                  ))}
                </ul>
                <p className="px-0.5 text-[11px] leading-relaxed text-muted-foreground">
                  Toko ini tidak perlu dikunjungi. Kalau sudah terlanjur berangkat, konfirmasi ke
                  admin.
                </p>
              </section>
            )}

            {openTasks.length === 0 ? (
              <Card className="border-emerald-500/30 bg-emerald-500/5">
                <CardContent className="flex flex-col items-center py-8 text-center">
                  <span className="grid h-10 w-10 place-items-center rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-400">
                    <Check className="h-5 w-5" />
                  </span>
                  <p className="mt-3 text-sm font-semibold">Semua toko sudah diproses</p>
                  <p className="mt-1 max-w-64 text-xs leading-relaxed text-muted-foreground">
                    {counts.done} toko selesai
                    {counts.failed > 0 ? `, ${counts.failed} gagal` : ""}
                    {counts.cancelled > 0 ? `, ${counts.cancelled} dibatalkan admin` : ""}. Tidak
                    ada tugas tersisa untuk hari ini.
                  </p>
                </CardContent>
              </Card>
            ) : filteredOpen.length === 0 && filteredDone.length > 0 ? null : (
              <section className="space-y-2.5" aria-label="Toko yang belum selesai">
                <div className="flex items-baseline justify-between gap-2 px-0.5">
                  <h2 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                    Belum selesai
                  </h2>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {query.trim() ? `${filteredOpen.length} hasil` : `${counts.open} toko lagi`}
                  </p>
                </div>

                {filteredOpen.length === 0 && filteredDone.length === 0 ? (
                  <div className="rounded-xl border bg-card px-4 py-8 text-center">
                    <p className="text-sm font-medium">Tidak ada toko yang cocok</p>
                    <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                      Coba kata kunci lain, atau lihat lagi semua toko hari ini.
                    </p>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="mt-3 h-9"
                      onClick={() => setQuery("")}
                    >
                      Hapus pencarian
                    </Button>
                  </div>
                ) : (
                  <ul className="space-y-2">
                    {filteredOpen.map((task) => {
                      const index = openTasks.findIndex((item) => item.id === task.id)
                      return (
                        <TaskCard
                          key={task.id}
                          task={task}
                          order={stepNumber(task, index < 0 ? 0 : index)}
                          isNext={index === 0}
                          expanded={expandedId === task.id || autoExpandId === task.id}
                          onToggle={() =>
                            setExpandedId((current) => (current === task.id ? null : task.id))
                          }
                          busy={busyId === task.id}
                          uploading={uploadingId === task.id}
                          failOpen={failTaskId === task.id}
                          failReason={failReason}
                          failNote={failNote}
                          carryLabel={
                            task.tanggal !== date ? formatDateShort(task.tanggal) : null
                          }
                          fleetLabel={
                            fleetByFo.get(`${task.tanggal}|${task.freight_order}`) ?? null
                          }
                          skrOpen={skrTaskId === task.id}
                          skrNote={skrNote}
                          onWa={() => void handleWa(task)}
                          onUpload={(file) => void handleUpload(task, file)}
                          onComplete={() => void handleComplete(task)}
                          onOpenSkr={() => openSkr(task)}
                          onCancelSkr={() => setSkrTaskId(null)}
                          onSkrNote={setSkrNote}
                          onSubmitSkr={() => void submitSkr()}
                          onOpenFail={() => openFail(task)}
                          onCancelFail={() => setFailTaskId(null)}
                          onFailReason={setFailReason}
                          onFailNote={setFailNote}
                          onSubmitFail={() => void submitFail()}
                        />
                      )
                    })}
                  </ul>
                )}
              </section>
            )}

            {filteredDone.length > 0 && (
              <section className="space-y-2" aria-label="Toko yang sudah diproses">
                <h2 className="px-0.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  Sudah diproses · {filteredDone.length}
                </h2>
                <ul className="divide-y overflow-hidden rounded-xl border bg-card">
                  {filteredDone.map((task, index) => (
                    <li key={task.id} className="flex items-center gap-2.5 px-3 py-2.5">
                      <span className="grid h-5 w-5 shrink-0 place-items-center rounded bg-muted text-[10px] font-semibold tabular-nums text-muted-foreground">
                        {stepNumber(task, index)}
                      </span>
                      <p className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
                        {task.customer_name}
                      </p>
                      {task.skr_partial && (
                        <Badge variant="warning" className="h-5 px-2 text-[10px]">
                          SKR
                        </Badge>
                      )}
                      <Badge variant={TASK_STATUS_BADGE[task.status]} className="h-5 px-2 text-[10px]">
                        {TASK_STATUS_LABEL[task.status]}
                      </Badge>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <p className="px-1 pt-1 text-center text-[11px] leading-relaxed text-muted-foreground">
              Pesan dikirim dari nomor WhatsApp kamu sendiri. Screenshot chat wajib diupload
              sebelum tugas bisa ditandai selesai.
            </p>
          </>
        )}
      </main>
    </div>
  )
}

function TaskCard({
  task,
  order,
  isNext,
  expanded,
  onToggle,
  busy,
  uploading,
  failOpen,
  failReason,
  failNote,
  carryLabel,
  fleetLabel,
  skrOpen,
  skrNote,
  onWa,
  onUpload,
  onComplete,
  onOpenSkr,
  onCancelSkr,
  onSkrNote,
  onSubmitSkr,
  onOpenFail,
  onCancelFail,
  onFailReason,
  onFailNote,
  onSubmitFail,
}: {
  task: DriverTask
  order: number
  isNext: boolean
  expanded: boolean
  onToggle: () => void
  busy: boolean
  uploading: boolean
  failOpen: boolean
  failReason: PreArrivalFailureReason
  failNote: string
  /** Tanggal asal kalau toko ini sisa dari hari sebelumnya. */
  carryLabel: string | null
  /** Status armada aktif untuk FO toko ini. */
  fleetLabel: string | null
  skrOpen: boolean
  skrNote: string
  onWa: () => void
  onUpload: (file: File | undefined) => void
  onComplete: () => void
  onOpenSkr: () => void
  onCancelSkr: () => void
  onSkrNote: (note: string) => void
  onSubmitSkr: () => void
  onOpenFail: () => void
  onCancelFail: () => void
  onFailReason: (reason: PreArrivalFailureReason) => void
  onFailNote: (note: string) => void
  onSubmitFail: () => void
}) {
  const phoneInvalid = !task.phone || task.phone_status !== "ok"
  const canUpload = task.status === "wa_dibuka" || task.status === "terkirim"
  const canComplete = task.status === "terkirim"
  const canWaAgain = task.status === "wa_dibuka" && !task.has_proof
  const mapsUrl =
    task.latitude != null && task.longitude != null
      ? `https://www.google.com/maps/search/?api=1&query=${task.latitude},${task.longitude}`
      : null

  const delivery = task.no_delivery.length > 0 ? `DO ${task.no_delivery.join(", ")}` : null

  const stepHint =
    task.status === "belum"
      ? phoneInvalid
        ? "Nomor WA toko belum valid. Hubungi admin untuk memperbaikinya."
        : "Langkah 1 · kabari toko lewat WhatsApp"
      : task.status === "wa_dibuka"
        ? "Langkah 2 · kirim screenshot chat WA"
        : "Langkah 3 · selesai setelah bongkar muat"

  const disabled = busy || uploading

  return (
    <li
      className={cn(
        "overflow-hidden rounded-xl border bg-card",
        isNext && "border-primary/35 ring-1 ring-primary/10",
      )}
    >
      {/* Baris ringkas: ketuk untuk membuka aksi toko ini. */}
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className="flex w-full items-start gap-2.5 p-3.5 text-left"
      >
        <span
          className={cn(
            "mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-md text-[11px] font-semibold tabular-nums",
            isNext ? "bg-primary text-primary-foreground" : "bg-secondary text-secondary-foreground",
          )}
          aria-label={`Urutan kunjungan ${order}`}
        >
          {order}
        </span>
        {/* Semua anak tombol berupa phrasing content (span) agar HTML valid. */}
        <span className="block min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <span className="block text-sm leading-snug font-semibold">
              {task.customer_name}
            </span>
            <Badge
              variant={TASK_STATUS_BADGE[task.status]}
              className="h-5 shrink-0 px-2 text-[10px]"
            >
              {TASK_STATUS_LABEL[task.status]}
            </Badge>
          </span>
          <span className="mt-0.5 block text-[11px] leading-relaxed text-muted-foreground">
            FO {task.freight_order}
            {delivery ? ` · ${delivery}` : ""}
          </span>
          {carryLabel && (
            <span className="mt-0.5 block text-[10px] font-medium text-amber-700 dark:text-amber-400">
              Sisa {carryLabel}
            </span>
          )}
          {fleetLabel && (
            <span className="mt-1 inline-flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-400">
              <Truck className="h-3 w-3" />
              {fleetLabel}
            </span>
          )}
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            "mt-0.5 h-4 w-4 shrink-0 text-muted-foreground transition-transform",
            expanded && "rotate-180",
          )}
        />
      </button>

      {expanded && (
        <div className="px-3.5 pb-3.5">
          <p
            className={cn(
              "text-[11px] leading-relaxed",
              task.status === "belum" && phoneInvalid
                ? "text-amber-700 dark:text-amber-400"
                : "text-muted-foreground",
            )}
          >
            {stepHint}
          </p>

          <div className="mt-2.5 space-y-2">
          {task.status === "belum" && (
            <Button
              type="button"
              className="h-11 w-full text-sm"
              onClick={onWa}
              disabled={disabled || phoneInvalid}
            >
              <MessageCircle className="h-4 w-4" />
              Kabari via WhatsApp
            </Button>
          )}

          {/* Satu aksi utama per kartu: setelah bukti masuk, langkahnya adalah
              menyelesaikan tugas — bukan mengunggah ulang. */}
          {canUpload && !canComplete && (
            <Button
              asChild
              className={cn("h-11 w-full text-sm", uploading && "pointer-events-none opacity-60")}
            >
              <label className="cursor-pointer">
                <Camera className="h-4 w-4" />
                {uploading ? "Mengunggah…" : task.has_proof ? "Ganti bukti" : "Upload bukti"}
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  disabled={uploading}
                  onChange={(event) => {
                    onUpload(event.target.files?.[0])
                    event.target.value = ""
                  }}
                />
              </label>
            </Button>
          )}

          {canComplete && (
            <Button
              type="button"
              className="h-11 w-full text-sm"
              onClick={onComplete}
              disabled={disabled}
            >
              <Check className="h-4 w-4" />
              Tandai selesai
            </Button>
          )}

          <div className="flex flex-wrap gap-2">
            {canComplete && (
              <Button
                asChild
                variant="outline"
                className={cn(
                  "h-9 flex-1 text-xs",
                  uploading && "pointer-events-none opacity-60",
                )}
              >
                <label className="cursor-pointer">
                  <Camera className="h-3.5 w-3.5" />
                  {uploading ? "Mengunggah…" : "Ganti bukti"}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    disabled={uploading}
                    onChange={(event) => {
                      onUpload(event.target.files?.[0])
                      event.target.value = ""
                    }}
                  />
                </label>
              </Button>
            )}
            {canWaAgain && (
              <Button
                type="button"
                variant="outline"
                className="h-9 flex-1 text-xs"
                onClick={onWa}
                disabled={disabled}
              >
                <Send className="h-3.5 w-3.5" />
                Buka WA lagi
              </Button>
            )}
            {canComplete && !skrOpen && (
              <Button
                type="button"
                variant="outline"
                className="h-9 flex-1 text-xs"
                onClick={onOpenSkr}
                disabled={disabled}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                Selesai + SKR
              </Button>
            )}
            {mapsUrl && (
              <Button asChild variant="outline" className="h-9 flex-1 text-xs">
                <a href={mapsUrl} target="_blank" rel="noreferrer">
                  <MapPin className="h-3.5 w-3.5" />
                  Rute
                </a>
              </Button>
            )}
            {!failOpen && (
              <Button
                type="button"
                variant="outline"
                className="h-9 flex-1 text-xs text-muted-foreground"
                onClick={onOpenFail}
                disabled={disabled}
              >
                <AlertTriangle className="h-3.5 w-3.5" />
                Kendala
              </Button>
            )}
          </div>
        </div>

        {skrOpen && (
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
                onClick={onCancelSkr}
                className="shrink-0 text-[11px] text-muted-foreground underline underline-offset-4"
              >
                Tutup
              </button>
            </div>

            <Input
              value={skrNote}
              onChange={(event) => onSkrNote(event.target.value)}
              placeholder="Contoh: 2 karton retur, 1 dus penyok"
              maxLength={500}
              className="h-9 text-sm"
            />

            <div className="flex gap-2">
              <Button
                type="button"
                className="h-10 flex-1 text-sm"
                onClick={onSubmitSkr}
                disabled={busy || skrNote.trim().length < 3}
              >
                Simpan selesai + SKR
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="h-10 text-sm"
                onClick={onCancelSkr}
              >
                Batal
              </Button>
            </div>
          </div>
        )}

        {failOpen && (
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
                onClick={onCancelFail}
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
                  onCancelFail()
                  onOpenSkr()
                }}
                disabled={disabled}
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
              {FAILURE_REASONS.map((reason) => {
                const active = failReason === reason
                return (
                  <button
                    key={reason}
                    type="button"
                    aria-pressed={active}
                    onClick={() => onFailReason(reason)}
                    className={cn(
                      "h-9 rounded-md border px-2 text-xs font-medium transition-colors",
                      active
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {FAILURE_REASON_LABEL[reason]}
                  </button>
                )
              })}
            </div>

            <Input
              value={failNote}
              onChange={(event) => onFailNote(event.target.value)}
              placeholder="Catatan tambahan (opsional)"
              maxLength={500}
              className="h-9 text-sm"
            />

            <div className="flex gap-2">
              <Button
                type="button"
                className="h-10 flex-1 text-sm"
                onClick={onSubmitFail}
                disabled={busy}
              >
                Simpan kendala
              </Button>
              <Button
                type="button"
                variant="ghost"
                className="h-10 text-sm"
                onClick={onCancelFail}
              >
                Batal
              </Button>
            </div>
          </div>
        )}
        </div>
      )}
    </li>
  )
}
