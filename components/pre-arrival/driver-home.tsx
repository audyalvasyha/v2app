"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import {
  CalendarDays,
  Camera,
  Check,
  LogOut,
  MapPin,
  MessageCircle,
  RefreshCw,
  Store,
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
  TASK_STATUS_LABEL,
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

const STATUS_DOT: Record<DriverTask["status"], string> = {
  belum: "bg-neutral-400",
  wa_dibuka: "bg-sky-600",
  terkirim: "bg-amber-600",
  selesai: "bg-emerald-600",
  gagal: "bg-red-600",
  dibatalkan: "bg-neutral-300",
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

  const isFinished = useCallback(
    (task: DriverTask) => task.status === "selesai" || task.status === "gagal",
    [],
  )

  const nextTaskId = useMemo(() => tasks.find((task) => !isFinished(task))?.id, [tasks, isFinished])

  const groups = useMemo(() => {
    const sorted = [...tasks].sort((a, b) => Number(isFinished(a)) - Number(isFinished(b)))
    const map = new Map<string, DriverTask[]>()
    for (const task of sorted) {
      const list = map.get(task.freight_order) ?? []
      list.push(task)
      map.set(task.freight_order, list)
    }
    for (const list of map.values()) {
      list.sort((a, b) => Number(isFinished(a)) - Number(isFinished(b)))
    }
    return [...map.entries()].sort(([, a], [, b]) => {
      const aActive = a.some((task) => !isFinished(task)) ? 0 : 1
      const bActive = b.some((task) => !isFinished(task)) ? 0 : 1
      return aActive - bActive
    })
  }, [tasks, isFinished])

  const counts = useMemo(() => {
    let done = 0
    for (const task of tasks) {
      if (task.status === "selesai" || task.status === "gagal") done++
    }
    return { total: tasks.length, done, open: tasks.length - done }
  }, [tasks])

  const progressPct = counts.total === 0 ? 0 : Math.round((counts.done / counts.total) * 100)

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

  const initial = (driver?.nama ?? "D").trim().charAt(0).toUpperCase() || "D"

  return (
    <div
      className="min-h-[100dvh] bg-background"
      style={{ paddingBottom: "calc(env(safe-area-inset-bottom) + 2rem)" }}
    >
      <header className="sticky top-0 z-20 border-b bg-card pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex max-w-[480px] items-center gap-3 px-4 py-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-secondary text-sm font-semibold text-secondary-foreground">
            {initial}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold leading-tight">
              {driver?.nama ?? "Memuat…"}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {driver?.nopol ?? "—"} · {formatDateShort(date)}
            </p>
          </div>
          <div className="relative shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={openDatePicker}
              aria-label={`Pilih tanggal, ${formatDateShort(date)}`}
            >
              <CalendarDays className="h-4 w-4" />
              Ganti hari
            </Button>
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
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={() => void loadTasks(false)}
            title="Muat ulang"
            aria-label="Muat ulang daftar"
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
        {!loading && !error && tasks.length > 0 && (
          <div className="mx-auto max-w-[480px] px-4 pb-3">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-xs text-muted-foreground">
                {counts.done} dari {counts.total} toko selesai
                {date !== todayWib() && " · bukan hari ini"}
              </p>
              {date !== todayWib() && (
                <button
                  type="button"
                  onClick={() => setDate(todayWib())}
                  className="text-xs font-medium text-foreground underline underline-offset-4"
                >
                  Kembali hari ini
                </button>
              )}
            </div>
            <div
              className="mt-2 h-1 overflow-hidden rounded-full bg-secondary"
              role="progressbar"
              aria-valuenow={progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div className="h-full bg-primary transition-all" style={{ width: `${progressPct}%` }} />
            </div>
          </div>
        )}
      </header>

      <main className="mx-auto max-w-[480px] space-y-3 px-4 py-4">
        {loading ? (
          <div className="space-y-2">
            <Skeleton className="h-20 w-full rounded-lg" />
            <Skeleton className="h-20 w-full rounded-lg" />
            <Skeleton className="h-20 w-full rounded-lg" />
          </div>
        ) : error ? (
          <Card>
            <CardContent className="space-y-3 py-6">
              <p className="text-sm">{error}</p>
              <Button type="button" variant="outline" onClick={() => void loadTasks()}>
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
                className="mt-4"
                onClick={() => void loadTasks()}
              >
                Muat ulang
              </Button>
            </CardContent>
          </Card>
        ) : (
          groups.map(([freightOrder, items]) => {
            const finished = items.filter((t) => t.status === "selesai" || t.status === "gagal").length
            return (
              <section key={freightOrder} className="overflow-hidden rounded-lg border bg-card">
                <div className="flex items-center justify-between border-b px-4 py-2.5">
                  <h2 className="text-[13px] font-semibold">FO {freightOrder}</h2>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {finished}/{items.length} selesai
                  </span>
                </div>
                <ul className="divide-y">
                  {items.map((task) => (
                    <TaskRow
                      key={task.id}
                      task={task}
                      isNext={nextTaskId === task.id}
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
                </ul>
              </section>
            )
          })
        )}

        <p className="px-1 pt-1 text-center text-[11px] leading-relaxed text-muted-foreground">
          Pesan dikirim dari nomor driver. Bukti screenshot wajib sebelum selesai.
        </p>
      </main>
    </div>
  )
}

function TaskRow({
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
  const isFirstStep = task.status === "belum"
  const canWaAgain = task.status === "wa_dibuka" && !task.has_proof
  const canUpload = task.status === "wa_dibuka" || task.status === "terkirim"
  const canComplete = task.status === "terkirim"
  const canFail = task.status !== "selesai" && task.status !== "gagal"
  const mapsUrl =
    task.latitude != null && task.longitude != null
      ? `https://www.google.com/maps/search/?api=1&query=${task.latitude},${task.longitude}`
      : null

  const delivery = task.no_delivery.length > 0 ? `DO ${task.no_delivery.join(", ")}` : null
  const done = task.status === "selesai" || task.status === "gagal"

  return (
    <li className={cn(done && "[&_p[data-title]]:text-muted-foreground")}>
      <div className="px-4 py-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                aria-hidden="true"
                className={cn("mt-1 h-2 w-2 shrink-0 rounded-full", STATUS_DOT[task.status])}
              />
              <p data-title className="truncate text-sm font-semibold leading-snug">
                {task.customer_name}
              </p>
              {isNext && (
                <span className="shrink-0 rounded border px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
                  Berikutnya
                </span>
              )}
            </div>
            <p className="mt-1 pl-4 text-xs leading-relaxed text-muted-foreground">
              {TASK_STATUS_LABEL[task.status]}
              {delivery ? ` · ${delivery}` : ""}
            </p>
          </div>
          {mapsUrl && (
            <a
              href={mapsUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex shrink-0 items-center gap-1 pt-0.5 text-xs font-medium text-muted-foreground underline underline-offset-4"
            >
              <MapPin className="h-3.5 w-3.5" />
              Maps
            </a>
          )}
        </div>

        {isFirstStep ? (
          <Button
            type="button"
            className="mt-3 w-full"
            onClick={onWa}
            disabled={busy || uploading}
          >
            <MessageCircle className="h-4 w-4" />
            Kabari via WhatsApp
          </Button>
        ) : (
          <div className="mt-3 flex gap-2">
            {canUpload && (
              <Button
                asChild
                variant="outline"
                className={cn("flex-1", uploading && "pointer-events-none opacity-60")}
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
                className="flex-1"
                onClick={onComplete}
                disabled={busy || uploading}
              >
                <Check className="h-4 w-4" />
                Selesai
              </Button>
            )}
            {canWaAgain && (
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={onWa}
                disabled={busy || uploading}
              >
                <MessageCircle className="h-4 w-4" />
                WA lagi
              </Button>
            )}
          </div>
        )}

        {canFail && !failOpen && (
          <div className="mt-2 flex justify-end">
            <button
              type="button"
              onClick={onOpenFail}
              disabled={busy || uploading}
              className="text-xs text-muted-foreground underline underline-offset-4 disabled:opacity-50"
            >
              Laporkan kendala
            </button>
          </div>
        )}

        {failOpen && (
          <div className="mt-3 space-y-2 rounded-lg border p-3">
            <p className="text-[13px] font-medium">Kendala di toko ini</p>
            <select
              value={failReason}
              onChange={(event) => onFailReason(event.target.value as PreArrivalFailureReason)}
              className="h-9 w-full rounded-md border bg-background px-2 text-sm"
              aria-label="Alasan gagal"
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
            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                size="sm"
                variant="destructive"
                onClick={onSubmitFail}
                disabled={busy}
              >
                Simpan
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={onCancelFail}>
                Batal
              </Button>
            </div>
          </div>
        )}
      </div>
    </li>
  )
}
