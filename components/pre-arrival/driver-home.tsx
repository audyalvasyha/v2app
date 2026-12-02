"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  CalendarDays,
  CalendarOff,
  Camera,
  CheckCircle2,
  LogOut,
  MapPin,
  MessageCircle,
  RefreshCw,
  XCircle,
} from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { useDriverBase } from "@/components/pre-arrival/driver-base"
import { usePageTitle } from "@/hooks/use-page-title"
import {
  FAILURE_REASONS,
  FAILURE_REASON_LABEL,
  type DriverSessionInfo,
  type DriverTask,
  type PreArrivalFailureReason,
} from "@/lib/pre-arrival/types"
import { formatDateShort, todayWib } from "@/lib/pre-arrival/format"
import { cn } from "@/lib/utils"

interface TasksResponse {
  ok: true
  driver: DriverSessionInfo
  date: string
  tasks: DriverTask[]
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
    task.no_delivery.length > 0 ? ` (dokumen [${task.no_delivery.join(", ")}])` : ""

  const lines = [
    `Halo, Bapak/Ibu pemilik [${task.customer_name}]!`,
    "",
    `Saya ${driverName}, Deliveryman Wings.`,
    `Pesanan Anda dengan FO ${task.freight_order}${documents} sedang dalam perjalanan. Mohon siapkan tempat dan penerima.`,
    "",
    "Ada pertanyaan? Balas pesan ini. Terima kasih telah memilih Wings!",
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

  const nextTask = useMemo(
    () => tasks.find((task) => task.status !== "selesai" && task.status !== "gagal"),
    [tasks],
  )

  const groups = useMemo(() => {
    const map = new Map<string, DriverTask[]>()
    for (const task of tasks) {
      const list = map.get(task.freight_order) ?? []
      list.push(task)
      map.set(task.freight_order, list)
    }
    return [...map.entries()]
  }, [tasks])

  const counts = useMemo(
    () => ({
      total: tasks.length,
      terkirim: tasks.filter((task) => task.status === "terkirim" || task.status === "selesai")
        .length,
      selesai: tasks.filter((task) => task.status === "selesai").length,
      gagal: tasks.filter((task) => task.status === "gagal").length,
    }),
    [tasks],
  )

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

  async function handleComplete(task: DriverTask) {
    setBusyId(task.id)
    try {
      const response = await fetch(`/api/driver/tasks/${task.id}/action`, {
        method: "POST",
        headers: ACTION_HEADERS,
        body: JSON.stringify({ action: "complete" }),
      })
      if (!response.ok) {
        toast.error(await readError(response, "Gagal menandai selesai."))
        return
      }
      toast.success("Tugas ditandai selesai.")
      await loadTasks(false)
    } catch {
      toast.error("Tidak bisa menghubungi server. Coba lagi.")
    } finally {
      setBusyId(null)
    }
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

  return (
    <div
      className="min-h-[100dvh]"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 2.5rem)" }}
    >
      <header className="sticky top-0 z-20 border-b border-border/70 bg-background/95 pt-[env(safe-area-inset-top)] backdrop-blur">
        <div className="mx-auto flex max-w-md items-center justify-between gap-3 px-4 pb-2 pt-3">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
              Midaa Driver
            </p>
            <p className="truncate text-sm font-semibold">{driver?.nama ?? "Memuat…"}</p>
            <p className="text-[11px] text-muted-foreground">{driver?.nopol ?? ""}</p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              onClick={() => window.location.reload()}
              title="Muat ulang aplikasi"
              aria-label="Muat ulang aplikasi"
            >
              <RefreshCw className="h-4 w-4" />
            </Button>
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
        </div>
        <div className="mx-auto flex max-w-md items-center gap-2 px-4 pb-3">
          <div className="relative">
            <button
              type="button"
              onClick={openDatePicker}
              aria-label={`Pilih tanggal, ${formatDateShort(date)}`}
              className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border bg-background px-3 text-sm font-medium shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/30 active:bg-accent"
            >
              <CalendarDays className="h-4 w-4 text-muted-foreground" />
              <span>{formatDateShort(date)}</span>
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
          {date !== todayWib() && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-10"
              onClick={() => setDate(todayWib())}
            >
              Hari ini
            </Button>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-md space-y-4 px-4 py-4">
        <div className="grid grid-cols-4 gap-2">
          <SummaryTile label="Toko" value={counts.total} />
          <SummaryTile label="Terkirim" value={counts.terkirim} tone="info" />
          <SummaryTile label="Selesai" value={counts.selesai} tone="success" />
          <SummaryTile label="Gagal" value={counts.gagal} tone="destructive" />
        </div>

        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-12 w-full rounded-lg" />
            <Skeleton className="h-12 w-full rounded-lg" />
            <Skeleton className="h-12 w-full rounded-lg" />
          </div>
        ) : error ? (
          <Card>
            <CardContent className="space-y-3 pt-4">
              <p className="text-sm text-destructive">{error}</p>
              <Button type="button" variant="outline" onClick={() => void loadTasks()}>
                Coba lagi
              </Button>
            </CardContent>
          </Card>
        ) : tasks.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center gap-1 py-8 text-center">
              <CalendarOff className="mb-1 h-8 w-8 text-muted-foreground/50" />
              <p className="text-sm font-medium">Belum ada tugas untuk tanggal ini.</p>
              <p className="text-xs text-muted-foreground">
                Hubungi admin kalau daftar toko hari ini belum masuk.
              </p>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="mt-2"
                onClick={() => void loadTasks()}
              >
                Muat ulang
              </Button>
            </CardContent>
          </Card>
        ) : (
          groups.map(([freightOrder, items]) => (
            <section key={freightOrder} className="space-y-2">
              <div className="flex items-center justify-between px-1">
                <h2 className="text-xs font-semibold uppercase tracking-[0.12em] text-muted-foreground">
                  FO {freightOrder}
                </h2>
                <span className="text-[11px] text-muted-foreground">{items.length} toko</span>
              </div>
              {items.map((task) => (
                <TaskCard
                  key={task.id}
                  task={task}
                  isNext={nextTask?.id === task.id}
                  busy={busyId === task.id}
                  uploading={uploadingId === task.id}
                  failOpen={failTaskId === task.id}
                  failReason={failReason}
                  failNote={failNote}
                  onWa={() => void handleWa(task)}
                  onUpload={(file) => void handleUpload(task, file)}
                  onComplete={() => void handleComplete(task)}
                  onOpenFail={() => openFail(task)}
                  onCancelFail={() => setFailTaskId(null)}
                  onFailReason={setFailReason}
                  onFailNote={setFailNote}
                  onSubmitFail={() => void submitFail()}
                />
              ))}
            </section>
          ))
        )}

        <p className="px-1 pt-2 text-center text-[10px] leading-relaxed text-muted-foreground">
          Pesan WA dikirim dari nomor driver sendiri. Screenshot chat wajib diunggah sebagai bukti.
        </p>
      </main>
    </div>
  )
}

function SummaryTile({
  label,
  value,
  tone = "default",
}: {
  label: string
  value: number
  tone?: "default" | "info" | "success" | "destructive"
}) {
  return (
    <div
      className={cn(
        "rounded-lg border bg-card px-2 py-2 text-center",
        tone === "info" && "border-sky-500/30 bg-sky-500/5",
        tone === "success" && "border-emerald-500/30 bg-emerald-500/5",
        tone === "destructive" && "border-destructive/30 bg-destructive/5",
      )}
    >
      <p className="text-lg font-semibold leading-tight tabular-nums">{value}</p>
      <p className="text-[10px] text-muted-foreground">{label}</p>
    </div>
  )
}

function TaskCard({
  task,
  isNext,
  busy,
  uploading,
  failOpen,
  failReason,
  failNote,
  onWa,
  onUpload,
  onComplete,
  onOpenFail,
  onCancelFail,
  onFailReason,
  onFailNote,
  onSubmitFail,
}: {
  task: DriverTask
  isNext: boolean
  busy: boolean
  uploading: boolean
  failOpen: boolean
  failReason: PreArrivalFailureReason
  failNote: string
  onWa: () => void
  onUpload: (file: File | undefined) => void
  onComplete: () => void
  onOpenFail: () => void
  onCancelFail: () => void
  onFailReason: (reason: PreArrivalFailureReason) => void
  onFailNote: (note: string) => void
  onSubmitFail: () => void
}) {
  const canWa = task.phone_status === "ok" && ["belum", "wa_dibuka"].includes(task.status)
  const canUpload = ["wa_dibuka", "terkirim"].includes(task.status)
  const canComplete = task.status === "terkirim"
  const canFail = !["selesai", "gagal"].includes(task.status)
  const mapsUrl =
    task.latitude != null && task.longitude != null
      ? `https://www.google.com/maps/search/?api=1&query=${task.latitude},${task.longitude}`
      : null

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border bg-card shadow-sm",
        isNext && "border-primary/60 ring-2 ring-primary/15",
        task.status === "wa_dibuka" && "border-sky-500/40",
        task.status === "terkirim" && "border-amber-500/40",
        task.status === "selesai" && "border-emerald-500/40 opacity-80",
        task.status === "gagal" && "border-destructive/40",
      )}
    >
      <div className="flex items-center gap-1.5 px-2.5 py-1.5">
        <p className="min-w-0 flex-1 truncate text-sm font-semibold">{task.customer_name}</p>

        <div className="flex shrink-0 items-center gap-1">
          {canWa && (
            <Button
              type="button"
              size="icon-sm"
              onClick={onWa}
              disabled={busy || uploading}
              title={task.status === "wa_dibuka" ? "Buka WA lagi" : "Kabari via WA"}
              aria-label={task.status === "wa_dibuka" ? "Buka WA lagi" : "Kabari via WA"}
            >
              <MessageCircle className="h-4 w-4" />
            </Button>
          )}

          {canUpload && (
            <Button
              asChild
              size="icon-sm"
              variant="outline"
              title={task.has_proof ? "Ganti bukti" : "Upload bukti"}
              aria-label={task.has_proof ? "Ganti bukti" : "Upload bukti"}
              className={cn(uploading && "pointer-events-none opacity-50")}
            >
              <label className="cursor-pointer">
                <Camera className="h-4 w-4" />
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
              size="icon-sm"
              onClick={onComplete}
              disabled={busy || uploading}
              title="Tandai selesai"
              aria-label="Tandai selesai"
              className="bg-emerald-600 text-white hover:bg-emerald-700"
            >
              <CheckCircle2 className="h-4 w-4" />
            </Button>
          )}

          {mapsUrl && (
            <Button asChild size="icon-sm" variant="ghost" title="Buka Maps" aria-label="Buka Maps">
              <a href={mapsUrl} target="_blank" rel="noreferrer">
                <MapPin className="h-4 w-4" />
              </a>
            </Button>
          )}

          {canFail && (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={onOpenFail}
              disabled={busy || uploading}
              title="Tandai gagal"
              aria-label="Tandai gagal"
            >
              <XCircle className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      {failOpen && (
        <div className="space-y-2 border-t bg-muted/30 px-3 py-2">
          <p className="text-xs font-medium">Kenapa gagal?</p>
          <select
            value={failReason}
            onChange={(event) => onFailReason(event.target.value as PreArrivalFailureReason)}
            className="h-9 w-full rounded-md border bg-background px-2 text-sm"
          >
            {FAILURE_REASONS.map((reason) => (
              <option key={reason} value={reason}>
                {FAILURE_REASON_LABEL[reason]}
              </option>
            ))}
          </select>
          <Input
            value={failNote}
            onChange={(event) => onFailNote(event.target.value)}
            placeholder="Catatan (opsional)"
            maxLength={500}
          />
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="destructive"
              onClick={onSubmitFail}
              disabled={busy}
            >
              Simpan gagal
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={onCancelFail}>
              Batal
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}
