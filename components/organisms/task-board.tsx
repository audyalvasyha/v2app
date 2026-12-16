"use client"

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { CheckCircle2, ChevronLeft,
    ChevronRight,
    Circle,
    Clock,
    Database,
    FileText,
    Hash,
    ImageIcon,
    Paperclip,
    Plus,
    RefreshCw,
    User,
    UserCheck,
    UserPlus,
    X,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
    Sheet,
    SheetContent,
    SheetDescription,
    SheetHeader,
    SheetTitle,
} from "@/components/ui/sheet"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { BoardPageSkeleton, ReviewPageSkeleton } from "@/components/molecules/view-skeleton"
import { ComplaintPlateSummary } from "@/components/organisms/complaint-plate-summary"
import { complaintPlateKey } from "@/lib/complaint-summary"
import { Textarea } from "@/components/ui/textarea"
import { SuggestField, type Suggestion } from "@/components/molecules/suggest-field"
import { supabase } from "@/utils/supabase"
import { cn } from "@/lib/utils"
import { formatDateShort, formatDateTimeWIB, formatNumber } from "@/lib/format"
import {
    announceTasksChanged,
    attributionPatch,
    ESCALATION_DAYS,
    isMissingTaskTable,
    nextStatus,
    normalizeTaskStatus,
    OVERDUE_DAYS,
    readLocalTasks,
    shortUser,
    sortTasks,
    statusLabel,
    TASK_ATTACHMENT_MAX_BYTES,
    TASK_RESOLUTION_REQUIRED_MESSAGE,
    TASK_STATUSES,
    ticketAgeClass,
    ticketAgeDays,
    ticketAgeLabel,
    ticketAgeLevel,
    isTaskAttachmentType,
    parseTaskAttachmentPaths,
    serializeTaskAttachmentPaths,
    withTaskSchemaHint,
    writeLocalTasks,
    type Task,
    type TaskInput,
    type TaskStatus,
} from "@/lib/tasks"

/** Ikon per kolom — dipakai di header kolom supaya status terbaca tanpa warna. */
const STATUS_ICON: Record<TaskStatus, React.ComponentType<{ className?: string }>> = {
    todo: Circle,
    progress: Clock,
    // Status lama tetap punya ikon agar data lama tidak kehilangan tipe;
    // kolomnya sudah tidak ditampilkan lagi.
    blocked: Clock,
    done: CheckCircle2,
}

/** Semua kategori dibatasi per halaman supaya board tidak memanjang terus. */
const PAGE_SIZE = 5

const INITIAL_PAGES: Record<TaskStatus, number> = {
    todo: 1,
    progress: 1,
    blocked: 1,
    done: 1,
}

interface TaskPage {
    cards: Task[]
    page: number
    pageCount: number
    startIndex: number
    endIndex: number
}

function paginateTasks(tasks: Task[], requestedPage: number): TaskPage {
    const pageCount = Math.max(1, Math.ceil(tasks.length / PAGE_SIZE))
    const page = Math.min(Math.max(1, requestedPage), pageCount)
    const startIndex = (page - 1) * PAGE_SIZE
    return {
        cards: tasks.slice(startIndex, startIndex + PAGE_SIZE),
        page,
        pageCount,
        startIndex,
        endIndex: Math.min(startIndex + PAGE_SIZE, tasks.length),
    }
}

/** Request ke route server R2 dengan access token Supabase user aktif. */
async function attachmentApi<T>(body: Record<string, unknown>): Promise<T> {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) throw new Error("Sesi tidak ditemukan. Silakan masuk ulang.")

    const response = await fetch("/api/attachments", {
        method: "POST",
        headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
    })
    const payload = (await response.json().catch(() => null)) as { error?: string } | null
    if (!response.ok) {
        throw new Error(payload?.error || `Permintaan lampiran gagal (${response.status}).`)
    }
    return payload as T
}

/** Hapus object R2; kegagalan cleanup tidak boleh menggagalkan simpan/hapus task. */
async function removeR2Attachment(path: string | null | undefined): Promise<void> {
    if (!path) return
    try {
        await attachmentApi({ action: "delete", path })
    } catch {
        // Objek yatim lebih baik daripada memblokir operasi utama user.
    }
}

/** MIME yang didukung untuk lampiran; fallback dari ekstensi bila browser kosong. */
function attachmentMime(file: File): "image/png" | "image/jpeg" | null {
    if (isTaskAttachmentType(file.type)) return file.type as "image/png" | "image/jpeg"
    const ext = file.name.split(".").pop()?.toLowerCase()
    if (ext === "png") return "image/png"
    if (ext === "jpg" || ext === "jpeg") return "image/jpeg"
    return null
}

/** Preview file lokal; object URL dibuat dan dibersihkan per file. */
function LocalAttachmentPreview({ file, alt }: { file: File; alt: string }) {
    const [url, setUrl] = useState<string | null>(null)

    useEffect(() => {
        const next = URL.createObjectURL(file)
        setUrl(next)
        return () => URL.revokeObjectURL(next)
    }, [file])

    return url ? (
        <img src={url} alt={alt} className="h-24 w-full object-cover" />
    ) : (
        <div className="h-24 w-full animate-pulse bg-muted" />
    )
}

/** Batas upload lewat server; body fungsi Vercel maksimal 4,5 MB. */
const SERVER_UPLOAD_MAX_BYTES = 4 * 1024 * 1024

/**
 * Kirim file lewat route server, bukan langsung ke R2. Dipakai saat browser
 * tidak bisa menjangkau R2: bucket tanpa CORS, atau jaringan yang memblokir
 * domain R2. Route meneruskan file ke bucket dengan kredensial server.
 */
async function uploadAttachmentViaServer(file: File, abandonedPath: string): Promise<{ path: string }> {
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    if (!token) throw new Error("Sesi tidak ditemukan. Silakan masuk ulang.")

    // PUT bisa saja sudah masuk ke R2 tetapi responsnya diblokir browser.
    // Hapus objek itu supaya bucket tidak menyimpan lampiran yatim.
    void removeR2Attachment(abandonedPath)

    const body = new FormData()
    body.append("file", file)
    const response = await fetch("/api/attachments", {
        method: "POST",
        headers: { Authorization: `Bearer ${token}` },
        body,
    })
    const payload = (await response.json().catch(() => null)) as { error?: string; path?: string } | null
    if (!response.ok || !payload?.path) {
        throw new Error(payload?.error || `Upload lampiran gagal (${response.status}).`)
    }
    return { path: payload.path }
}

/** Validasi + upload satu lampiran ke R2. Mengembalikan object key bila sukses. */
async function uploadTaskAttachment(file: File): Promise<{ path: string } | { error: string }> {
    const mime = attachmentMime(file)
    if (!mime) return { error: "Lampiran harus berupa gambar PNG atau JPEG." }
    if (file.size > TASK_ATTACHMENT_MAX_BYTES) {
        return { error: "Ukuran lampiran maksimal 5 MB." }
    }

    let ticket: { uploadUrl: string; path: string; headers?: Record<string, string> }
    try {
        ticket = await attachmentApi({
            action: "upload",
            filename: file.name,
            contentType: mime,
            size: file.size,
        })
    } catch (uploadError) {
        return {
            error: uploadError instanceof Error ? uploadError.message : "Gagal menyiapkan upload lampiran.",
        }
    }

    try {
        const uploadResponse = await fetch(ticket.uploadUrl, {
            method: "PUT",
            headers: ticket.headers,
            body: file,
        })
        if (!uploadResponse.ok) {
            throw new Error(`Upload ke R2 gagal (${uploadResponse.status}).`)
        }
        return { path: ticket.path }
    } catch (uploadError) {
        const detail = uploadError instanceof Error ? uploadError.message : "tidak diketahui"

        // File kecil masih bisa diselamatkan lewat server. File besar tidak:
        // Vercel menolak body di atas 4,5 MB.
        if (file.size <= SERVER_UPLOAD_MAX_BYTES) {
            try {
                return await uploadAttachmentViaServer(file, ticket.path)
            } catch (fallbackError) {
                const fallbackDetail =
                    fallbackError instanceof Error ? fallbackError.message : "tidak diketahui"
                return { error: `Gagal upload lampiran: ${fallbackDetail}. Periksa konfigurasi CORS bucket R2.` }
            }
        }

        return {
            error: `Gagal upload lampiran: ${detail}. File lebih dari 4 MB, jadi tidak bisa lewat server. Periksa konfigurasi CORS bucket R2.`,
        }
    }
}

/** Nama tampilan untuk email atribusi; fallback ke bagian sebelum @. */
function displayNameFor(email: string | null | undefined, names: Record<string, string>): string {
    if (!email) return "—"
    return names[email.trim().toLowerCase()] || shortUser(email)
}

/** Normalisasi customer_id: buang spasi dan nol depan agar lookup konsisten. */
function customerKey(value: string | null | undefined): string {
    const raw = (value ?? "").trim()
    return /^\d+$/.test(raw) ? raw.replace(/^0+(?=\d)/, "") : raw
}

/** Tipe penyimpanan aktif: tabel Supabase, atau cadangan localStorage. */
type StorageMode = "remote" | "local"

interface TaskBoardProps {
    /** Kata kunci dari search header — papan ikut menyaring semua identitas komplain */
    search: string
    /** Papan kanban atau halaman ringkasan per nopol (menu Review). */
    viewMode?: "board" | "review"
    /** Admin boleh menghapus komplain siapa pun; user lain hanya miliknya. */
    canDeleteAll?: boolean
}

export function TaskBoard({ search, viewMode = "board", canDeleteAll = false }: TaskBoardProps) {
    const [tasks, setTasks] = useState<Task[]>([])
    const [mode, setMode] = useState<StorageMode>("remote")
    const [isLoading, setIsLoading] = useState(true)
    const [error, setError] = useState<string | null>(null)
    /** Nopol yang sedang dibuka di halaman detail Review; null = daftar nopol. */
    const [reviewPlate, setReviewPlate] = useState<string | null>(null)
    /** Tab status yang sedang dibuka di mobile; desktop tetap menampilkan semua kolom. */
    const [mobileStatus, setMobileStatus] = useState<TaskStatus>("todo")
    /** Halaman aktif per kategori (1-based). */
    const [pages, setPages] = useState<Record<TaskStatus, number>>(INITIAL_PAGES)
    /** Komplain yang sedang dibuka di dialog; null = dialog komplain baru */
    const [editing, setEditing] = useState<Task | null>(null)
    /** Status awal saat dialog dibuka dari aksi "pindah ke Selesai". */
    const [initialStatus, setInitialStatus] = useState<TaskStatus | null>(null)
    const [sheetOpen, setSheetOpen] = useState(false)
    const [dragOver, setDragOver] = useState<TaskStatus | null>(null)
    /** Email user login — dipakai untuk atribusi buat / FU / selesaikan */
    const [userEmail, setUserEmail] = useState<string | null>(null)
    /** email → display_name untuk kartu dan dialog atribusi. */
    const [userNames, setUserNames] = useState<Record<string, string>>({})
    /** Master untuk autocomplete: sales dari tabel `salesman`, plat dari `equipment` */
    const [salesOptions, setSalesOptions] = useState<{ nik: string; nama: string }[]>([])
    const [plateOptions, setPlateOptions] = useState<string[]>([])
    /** customer_id → customer_name, supaya kartu menampilkan nama toko. */
    const [customerNames, setCustomerNames] = useState<Record<string, string>>({})
    /** ID yang sudah diminta; mencegah effect fetch berulang saat toko tidak ditemukan. */
    const requestedCustomerIds = useRef<Set<string>>(new Set())

    /** Halaman detail memakai scroll utama, jadi kembalikan posisi ke atas. */
    const scrollAppToTop = () => {
        document.getElementById("app-scroll")?.scrollTo({ top: 0, behavior: "auto" })
    }

    const openReviewPlate = (key: string) => {
        setReviewPlate(key)
        scrollAppToTop()
    }

    const closeReviewDetail = () => {
        setReviewPlate(null)
        scrollAppToTop()
    }

    // Detail nopol hanya hidup di menu Review. Pindah ke papan berarti
    // kembali ke daftar nopol saat menu Review dibuka lagi.
    useEffect(() => {
        if (viewMode !== "review") {
            setReviewPlate(null)
        } else {
            scrollAppToTop()
        }
    }, [viewMode])

    const openCreate = () => {
        setEditing(null)
        setInitialStatus(null)
        setSheetOpen(true)
    }

    const openEdit = (task: Task, status?: TaskStatus) => {
        setEditing(task)
        setInitialStatus(status ?? null)
        setSheetOpen(true)
    }

    useEffect(() => {
        let cancelled = false
        try {
            void supabase.auth
                .getSession()
                .then(({ data }) => {
                    if (!cancelled) setUserEmail(data.session?.user.email ?? null)
                })
                .catch(() => {
                    if (!cancelled) setUserEmail(null)
                })
        } catch {
            // Env Supabase belum siap — atribusi jatuh ke null, papan tetap jalan.
            setUserEmail(null)
        }
        return () => {
            cancelled = true
        }
    }, [])

    // Nama pelaku lintas user; RPC hanya mengembalikan email + display_name
    // (dari public.users.full_name lewat user_roles.sql). Kalau SQL belum
    // dijalankan, fallback ke bagian sebelum @.
    useEffect(() => {
        let cancelled = false
        void supabase
            .rpc("app_user_names")
            .then(
                ({ data, error }) => {
                    if (cancelled || error) return
                    const next: Record<string, string> = {}
                    for (const row of (data ?? []) as { email?: string; display_name?: string }[]) {
                        const email = String(row.email ?? "").trim().toLowerCase()
                        const name = String(row.display_name ?? "").trim()
                        if (email && name) next[email] = name
                    }
                    setUserNames(next)
                },
                () => {
                    // Nama tidak tersedia — tampilan memakai fallback lokal.
                },
            )
        return () => {
            cancelled = true
        }
    }, [])

    // Master data untuk kolom sales & plat. Gagal dimuat = kolom tetap bisa
    // diketik manual, jadi tidak perlu memblokir form.
    useEffect(() => {
        let cancelled = false

        /** Rapikan hasil beberapa sumber menjadi satu daftar nopol unik. */
        function uniquePlates(values: unknown[]): string[] {
            return Array.from(
                new Set(values.map((value) => String(value ?? "").trim()).filter(Boolean)),
            ).sort((a, b) => a.localeCompare(b))
        }

        async function loadPlateOptions(): Promise<string[]> {
            // RPC ini hanya mengembalikan nopol, sehingga aman untuk role
            // terbatas yang tabel equipment-nya sengaja dikunci RLS.
            try {
                const { data, error } = await supabase.rpc("app_equipment_plates")
                if (!error) {
                    const plates = uniquePlates((data ?? []).map((row: any) => row.license_plate))
                    if (plates.length > 0) return plates
                }
            } catch {
                // RPC belum dipasang — lanjut ke fallback di bawah.
            }

            // Sebelum SQL baru dijalankan: admin masih bisa membaca equipment,
            // sedangkan role terbatas memakai nopol SKR/outbound yang terbuka.
            const [equipmentRes, outboundRes, skrRes] = await Promise.all([
                supabase
                    .from("equipment")
                    .select("license_plate")
                    .not("license_plate", "is", null)
                    .order("license_plate", { ascending: true })
                    .limit(2000),
                supabase
                    .from("armada_outbound")
                    .select("no_polisi")
                    .not("no_polisi", "is", null)
                    .order("no_polisi", { ascending: true })
                    .limit(2000),
                supabase
                    .from("skr_detail")
                    .select("license_no")
                    .not("license_no", "is", null)
                    .order("license_no", { ascending: true })
                    .limit(2000),
            ])

            return uniquePlates([
                ...(equipmentRes.data ?? []).map((row: any) => row.license_plate),
                ...(outboundRes.data ?? []).map((row: any) => row.no_polisi),
                ...(skrRes.data ?? []).map((row: any) => row.license_no),
            ])
        }

        async function loadReferences() {
            try {
                const [salesRes, plates] = await Promise.all([
                    supabase
                        .from("salesman")
                        .select("nik,nama")
                        .order("nama", { ascending: true })
                        .limit(2000),
                    loadPlateOptions(),
                ])
                if (cancelled) return

                if (!salesRes.error) {
                    setSalesOptions(
                        (salesRes.data ?? [])
                            .map((row: any) => ({
                                nik: String(row.nik ?? ""),
                                nama: String(row.nama ?? "").trim(),
                            }))
                            .filter((row) => row.nama),
                    )
                }

                setPlateOptions(plates)
            } catch {
                // Tabel master belum tersedia — biarkan kosong, input tetap jalan.
            }
        }
        void loadReferences()
        return () => {
            cancelled = true
        }
    }, [])

    // ── Muat data ─────────────────────────────────────────────────────
    const load = useCallback(async () => {
        setIsLoading(true)
        try {
            const { data, error: fetchError } = await supabase
                .from("tasks")
                .select("*")
                .order("created_at", { ascending: false })

            if (fetchError) {
                if (isMissingTaskTable(fetchError.message)) {
                    // Tabel belum dibuat → mode lokal, bukan error yang bikin buntu.
                    setMode("local")
                    setTasks(readLocalTasks())
                    setError(null)
                } else {
                    setError(fetchError.message)
                }
                return
            }

            setMode("remote")
            setTasks(((data ?? []) as Task[]).slice().sort(sortTasks))
            setError(null)
        } catch (e) {
            // Env Supabase belum siap / jaringan mati → tetap bisa dipakai lokal.
            setMode("local")
            setTasks(readLocalTasks())
            setError(e instanceof Error ? e.message : "Gagal memuat komplain")
        } finally {
            setIsLoading(false)
        }
    }, [])

    useEffect(() => {
        void load()
    }, [load])

    // ── Simpan / hapus / geser ────────────────────────────────────────
    const saveTask = async (input: TaskInput, target: Task | null): Promise<string | null> => {
        // Lapisan kedua: jangan pernah menyimpan status Selesai tanpa dokumentasi.
        if (input.status === "done" && !input.resolution_attachment_path) {
            return TASK_RESOLUTION_REQUIRED_MESSAGE
        }
        const patch = attributionPatch(target, input.status, userEmail)

        if (mode === "local") {
            const next = target
                ? tasks.map((t) => (t.id === target.id ? ({ ...t, ...input, ...patch } as Task) : t))
                : [
                    {
                        id: crypto.randomUUID(),
                        created_at: new Date().toISOString(),
                        created_by: userEmail,
                        // Kolom warisan; UI memakai umur tiket, bukan prioritas manual.
                        priority: "normal",
                        followed_up_by: null,
                        followed_up_at: null,
                        resolved_by: null,
                        resolved_at: null,
                        ...input,
                        ...patch,
                    } as Task,
                    ...tasks,
                ]
            setTasks(next)
            writeLocalTasks(next)
            announceTasksChanged()
            return null
        }

        try {
            if (target) {
                const { data, error: updateError } = await supabase
                    .from("tasks")
                    .update({ ...input, ...patch })
                    .eq("id", target.id)
                    .select()
                    .single()
                if (updateError) return withTaskSchemaHint(updateError.message)
                setTasks((prev) =>
                    prev.map((t) => (t.id === target.id ? ((data ?? t) as Task) : t)),
                )
                announceTasksChanged()
                return null
            }

            const { data, error: insertError } = await supabase
                .from("tasks")
                .insert({ ...input, created_by: userEmail, ...patch })
                .select()
                .single()
            if (insertError) return withTaskSchemaHint(insertError.message)
            if (data) setTasks((prev) => [data as Task, ...prev])
            announceTasksChanged()
            return null
        } catch (e) {
            return e instanceof Error ? e.message : "Gagal menyimpan komplain"
        }
    }

    const removeTask = async (target: Task): Promise<string | null> => {
        if (mode === "local") {
            const next = tasks.filter((t) => t.id !== target.id)
            setTasks(next)
            writeLocalTasks(next)
            announceTasksChanged()
            for (const path of [
                ...parseTaskAttachmentPaths(target.attachment_path),
                ...parseTaskAttachmentPaths(target.resolution_attachment_path),
            ]) {
                void removeR2Attachment(path)
            }
            return null
        }

        try {
            const { error: deleteError } = await supabase.from("tasks").delete().eq("id", target.id)
            if (deleteError) return deleteError.message
            setTasks((prev) => prev.filter((t) => t.id !== target.id))
            announceTasksChanged()
            for (const path of [
                ...parseTaskAttachmentPaths(target.attachment_path),
                ...parseTaskAttachmentPaths(target.resolution_attachment_path),
            ]) {
                void removeR2Attachment(path)
            }
            return null
        } catch (e) {
            return e instanceof Error ? e.message : "Gagal menghapus komplain"
        }
    }

    const moveTask = async (task: Task, status: TaskStatus) => {
        if (task.status === status) return
        // Status Selesai butuh dokumentasi. Buka dialog dengan status itu sudah
        // terpilih supaya user bisa langsung mengunggah lampirannya.
        if (status === "done" && !task.resolution_attachment_path) {
            openEdit(task, "done")
            return
        }
        const previous = tasks
        const patch = attributionPatch(task, status, userEmail)
        const next = previous.map((t) => (t.id === task.id ? ({ ...t, status, ...patch } as Task) : t))
        setTasks(next)
        setPages((prev) => ({ ...prev, [status]: 1 }))
        setError(null)

        if (mode === "local") {
            writeLocalTasks(next)
            announceTasksChanged()
            return
        }

        try {
            const { error: updateError } = await supabase
                .from("tasks")
                .update({ status, ...patch })
                .eq("id", task.id)
            if (updateError) {
                setTasks(previous)
                setError(updateError.message)
            } else {
                announceTasksChanged()
            }
        } catch (e) {
            setTasks(previous)
            setError(e instanceof Error ? e.message : "Gagal memindahkan komplain")
        }
    }

    // Nama toko untuk kartu: ambil per customer_id yang belum punya nama.
    // Jangan pakai ref penanda "sudah diminta": di StrictMode effect pertama
    // dibatalkan dan penanda itu membuat percobaan kedua tidak jalan.
    useEffect(() => {
        const ids = Array.from(
            new Set(
                tasks
                    .map((task) => customerKey(task.customer_no))
                    .filter((value) => !!value && /^\d+$/.test(value)),
            ),
        ).filter((id) => !customerNames[id] && !requestedCustomerIds.current.has(id))
        if (ids.length === 0) return
        for (const id of ids) requestedCustomerIds.current.add(id)

        let cancelled = false
        supabase
            .from("customers_ringkas")
            .select("customer_id,customer_name")
            .in("customer_id", ids.map(Number))
            .then(({ data, error }) => {
                if (cancelled || error) return
                setCustomerNames((prev) => {
                    const next = { ...prev }
                    for (const row of data ?? []) {
                        next[String(row.customer_id)] = String(row.customer_name ?? "")
                    }
                    return next
                })
            })
        return () => {
            cancelled = true
        }
    }, [tasks, customerNames])

    // ── Turunan tampilan ──────────────────────────────────────────────
    const searchLower = search.trim().toLowerCase()

    const visible = useMemo(() => {
        return tasks.filter((t) => {
            if (!searchLower) return true
            return [
                t.title,
                t.description,
                t.sales_name,
                t.license_plate,
                t.delivery_no,
                t.freight_order,
                t.customer_no,
                t.customer_no ? customerNames[customerKey(t.customer_no)] : "",
                t.created_by,
                t.followed_up_by,
                t.resolved_by,
            ].some((value) => String(value ?? "").toLowerCase().includes(searchLower))
        })
    }, [tasks, searchLower, customerNames])

    const byStatus = useMemo(() => {
        const map: Record<TaskStatus, Task[]> = { todo: [], progress: [], blocked: [], done: [] }
        for (const task of visible) {
            // `blocked` lama masuk ke kolom Diproses; data lama tidak
            // dihapus dan akan tersimpan sebagai progress saat diedit ulang.
            const column = map[normalizeTaskStatus(task.status)]
            if (column) column.push(task)
        }
        for (const status of TASK_STATUSES) map[status.id].sort(sortTasks)
        // Arsip selesai dibaca dari yang paling baru diselesaikan. Urutan
        // lama (prioritas lalu paling lama) membuat halaman pertama justru
        // berisi komplain selesai paling usang.
        map.done.sort((a, b) => {
            const at = a.resolved_at ?? a.created_at ?? ""
            const bt = b.resolved_at ?? b.created_at ?? ""
            return bt.localeCompare(at)
        })
        return map
    }, [visible])

    const pagedByStatus = useMemo(() => {
        const result = {} as Record<TaskStatus, TaskPage>
        for (const status of TASK_STATUSES) {
            result[status.id] = paginateTasks(byStatus[status.id], pages[status.id])
        }
        return result
    }, [byStatus, pages])

    // Filter baru selalu mulai dari halaman 1; saat data menyusut, halaman
    // aktif dijepit agar tidak menunjuk halaman kosong.
    useEffect(() => {
        setPages(INITIAL_PAGES)
    }, [searchLower])
    useEffect(() => {
        setPages((prev) => {
            let changed = false
            const next = { ...prev }
            for (const status of TASK_STATUSES) {
                const pageCount = Math.max(1, Math.ceil(byStatus[status.id].length / PAGE_SIZE))
                if (next[status.id] > pageCount) {
                    next[status.id] = pageCount
                    changed = true
                }
            }
            return changed ? next : prev
        })
    }, [byStatus])

    if (isLoading) {
        return viewMode === "review" ? <ReviewPageSkeleton /> : <BoardPageSkeleton />
    }

    const reviewDetailOpen =
        viewMode === "review" &&
        !!reviewPlate &&
        tasks.some((task) => complaintPlateKey(task.license_plate) === reviewPlate)

    return (
        <div className="min-w-0 space-y-4">
            {mode === "local" && (
                <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/5 px-4 py-3 text-xs">
                    <Database className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                    <div className="space-y-0.5">
                        <p className="font-medium text-amber-700 dark:text-amber-400">
                            Mode lokal — tabel <code className="font-mono">tasks</code> belum ada
                        </p>
                        <p className="leading-relaxed text-muted-foreground">
                            Hanya tersimpan di browser ini. Jalankan{" "}
                            <code className="font-mono">supabase/sql/tasks.sql</code> agar tersimpan
                            untuk semua user.
                        </p>
                    </div>
                </div>
            )}

            {error && (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
                    <div className="min-w-0">
                        <p className="font-medium text-destructive">Gagal memuat papan komplain</p>
                        <p className="mt-0.5 break-words text-xs text-muted-foreground">{error}</p>
                    </div>
                    <Button variant="outline" size="sm" className="h-8 gap-1.5 bg-card" onClick={() => void load()}>
                        <RefreshCw className="h-3.5 w-3.5" /> Coba lagi
                    </Button>
                </div>
            )}

            {/* Kontrol papan — di Review tidak perlu filter atau tombol buat baru. */}
            {!reviewDetailOpen && viewMode !== "review" && (
                <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                    <p className="min-w-0 text-xs tabular-nums text-muted-foreground">
                        {formatNumber(visible.length)} komplain ditampilkan
                        {searchLower ? " (terfilter)" : ""}
                    </p>
                    <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
                        <Button
                            size="sm"
                            className="h-[42px] w-full gap-1.5 px-4 sm:w-auto"
                            onClick={openCreate}
                        >
                            <Plus className="h-4 w-4" /> Komplain baru
                        </Button>
                    </div>
                </div>
            )}

            {viewMode === "review" && (
                <ComplaintPlateSummary
                    tasks={tasks}
                    visibleTasks={visible}
                    selectedKey={reviewPlate}
                    userNames={userNames}
                    onSelectPlate={openReviewPlate}
                    onBack={closeReviewDetail}
                    onOpenTask={(task) => openEdit(task)}
                />
            )}

            {/* Navigasi status khusus mobile: satu kolom per tab. */}
            <div
                role="tablist"
                aria-label="Kategori komplain"
                className={cn(
                    "grid grid-cols-3 gap-1 rounded-lg md:hidden",
                    viewMode !== "board" && "hidden",
                )}
            >
                {TASK_STATUSES.map((status) => {
                    const Icon = STATUS_ICON[status.id]
                    const active = mobileStatus === status.id
                    return (
                        <button
                            key={status.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            aria-controls={`task-panel-${status.id}`}
                            onClick={() => setMobileStatus(status.id)}
                            className={cn(
                                "flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-medium leading-tight transition-colors",
                                active
                                    ? "bg-card text-foreground shadow-sm ring-1 ring-border/70 dark:bg-secondary"
                                    : "bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground",
                            )}
                        >
                            <Icon className={cn("h-3.5 w-3.5 shrink-0", active ? "text-foreground" : "text-muted-foreground")} />
                            <span className="truncate">{status.label}</span>
                        </button>
                    )
                })}
            </div>

            {/* Papan kanban — semua kolom hanya di desktop; mobile mengikuti tab. */}
            <div
                className={cn(
                    "grid min-w-0 gap-3 md:grid-cols-3",
                    viewMode !== "board" && "hidden",
                )}
            >
                {TASK_STATUSES.map((status) => {
                    const Icon = STATUS_ICON[status.id]
                    const column = byStatus[status.id]
                    const paged = pagedByStatus[status.id]
                    const displayed = paged.cards
                    return (
                        <section
                            key={status.id}
                            id={`task-panel-${status.id}`}
                            aria-label={`Kolom ${status.label}`}
                            onDragOver={(e) => {
                                e.preventDefault()
                                e.dataTransfer.dropEffect = "move"
                                setDragOver(status.id)
                            }}
                            onDragLeave={(e) => {
                                // Hanya lepas highlight saat kursor benar-benar keluar kolom.
                                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                                    setDragOver((prev) => (prev === status.id ? null : prev))
                                }
                            }}
                            onDrop={(e) => {
                                e.preventDefault()
                                setDragOver(null)
                                const id = e.dataTransfer.getData("text/plain")
                                const task = tasks.find((t) => t.id === id)
                                if (task) void moveTask(task, status.id)
                            }}
                            className={cn(
                                "flex min-w-0 flex-col rounded-xl border border-border/60 bg-muted/20 p-2.5 transition-colors",
                                mobileStatus !== status.id && "hidden md:flex",
                                dragOver === status.id && "border-primary/50 bg-primary/5",
                            )}
                        >
                            <header className="mb-2 flex items-center justify-between gap-2 border-b border-border/60 px-1 pb-2">
                                <h2 className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                                    <Icon className="h-3.5 w-3.5" />
                                    {status.label}
                                </h2>
                                <span className="text-xs tabular-nums text-muted-foreground">
                                    {column.length}
                                </span>
                            </header>

                            <div className="flex flex-col gap-2">
                                {displayed.map((task) => {
                                    const ageLevel = ticketAgeLevel(task)
                                    const ageLabel = ticketAgeLabel(task)
                                    const ageDays = Math.floor(ticketAgeDays(task))
                                    const next = nextStatus(task.status)
                                    // Aksi terakhir: selesai → FU → dibuat.
                                    const latestAudit = task.resolved_by
                                        ? {
                                              icon: UserCheck,
                                              label: "Diselesaikan oleh",
                                              email: task.resolved_by,
                                              at: task.resolved_at,
                                          }
                                        : task.followed_up_by
                                          ? {
                                                icon: User,
                                                label: "Diproses oleh",
                                                email: task.followed_up_by,
                                                at: task.followed_up_at,
                                            }
                                          : {
                                                icon: UserPlus,
                                                label: "Dibuat oleh",
                                                email: task.created_by,
                                                at: task.created_at,
                                            }
                                    const LatestAuditIcon = latestAudit.icon
                                    return (
                                        <div
                                            key={task.id}
                                            draggable
                                            onDragStart={(e) => {
                                                e.dataTransfer.setData("text/plain", task.id)
                                                e.dataTransfer.effectAllowed = "move"
                                            }}
                                            onClick={() => openEdit(task)}
                                            className={cn(
                                                "group cursor-pointer rounded-lg border bg-card p-3 transition-colors hover:border-primary/40",
                                                ageLevel === "overdue" && "border-l-2 border-l-destructive",
                                                ageLevel === "attention" && "border-l-2 border-l-amber-500",
                                                task.status === "done" && "bg-card/60",
                                            )}
                                        >
                                            <div className="flex items-start justify-between gap-2">
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation()
                                                        openEdit(task)
                                                    }}
                                                    className={cn(
                                                        "min-w-0 flex-1 break-words text-left text-sm font-medium leading-snug [overflow-wrap:anywhere]",
                                                        task.status === "done" && "text-muted-foreground line-through",
                                                    )}
                                                >
                                                    {task.title}
                                                </button>
                                                {next && (
                                                    <button
                                                        type="button"
                                                        title={`Pindahkan ke ${statusLabel(next)}`}
                                                        aria-label={`Pindahkan ${task.title} ke ${statusLabel(next)}`}
                                                        onClick={(e) => {
                                                            e.stopPropagation()
                                                            void moveTask(task, next)
                                                        }}
                                                        className="shrink-0 rounded-md p-1 text-muted-foreground opacity-100 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
                                                    >
                                                        <ChevronRight className="h-3.5 w-3.5" />
                                                    </button>
                                                )}
                                            </div>

                                            {task.description && task.status !== "done" && (
                                                <p className="mt-1 line-clamp-2 break-words text-xs leading-relaxed text-muted-foreground">
                                                    {task.description}
                                                </p>
                                            )}

                                            {(task.license_plate || task.delivery_no || task.freight_order) && task.status !== "done" && (
                                                <div className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                                                    {task.license_plate && (
                                                        <span className="min-w-0 break-words" title="No. plat mobil">{task.license_plate}</span>
                                                    )}
                                                    {task.delivery_no && (
                                                        <span className="inline-flex min-w-0 max-w-full items-center gap-1" title="No. delivery">
                                                            <FileText className="h-3 w-3 shrink-0" />
                                                            <span className="min-w-0 break-words [overflow-wrap:anywhere]">{task.delivery_no}</span>
                                                        </span>
                                                    )}
                                                    {task.freight_order && (
                                                        <span className="inline-flex min-w-0 max-w-full items-center gap-1" title="No. freight order">
                                                            <Hash className="h-3 w-3 shrink-0" />
                                                            <span className="min-w-0 break-words [overflow-wrap:anywhere]">{task.freight_order}</span>
                                                        </span>
                                                    )}
                                                </div>
                                            )}

                                            {(task.sales_name || task.customer_no) && task.status !== "done" && (
                                                <div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                                                    {task.sales_name && (
                                                        <span className="min-w-0 break-words" title="Nama sales">{task.sales_name}</span>
                                                    )}
                                                    {task.sales_name && task.customer_no && (
                                                        <span aria-hidden className="text-muted-foreground/60">
                                                            •
                                                        </span>
                                                    )}
                                                    {task.customer_no && (
                                                        <span
                                                            className="inline-flex min-w-0 items-center gap-1"
                                                            title={`ID pelanggan ${task.customer_no}`}
                                                        >
                                                            <span className="truncate">
                                                                {customerNames[customerKey(task.customer_no)] ||
                                                                    (/^\d+$/.test(task.customer_no)
                                                                        ? `#${task.customer_no}`
                                                                        : task.customer_no)}
                                                            </span>
                                                        </span>
                                                    )}
                                                </div>
                                            )}

                                            {/* Footer: umur tiket + indikator lampiran, lalu pelaku terakhir.
                                                flex-wrap mencegah ikon dan nama saling menimpa di kartu sempit. */}
                                            <div
                                                className="mt-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-t border-border/60 pt-2 text-xs leading-snug text-muted-foreground"
                                                onClick={(e) => e.stopPropagation()}
                                            >
                                                <div className="flex shrink-0 items-center gap-2">
                                                    {task.status !== "done" && (
                                                        <Badge
                                                            variant="outline"
                                                            title={`Umur tiket: ${ageLabel}. Perlu FU setelah ${ESCALATION_DAYS} hari, terlambat setelah ${OVERDUE_DAYS} hari.`}
                                                            className={cn("shrink-0", ticketAgeClass(ageLevel))}
                                                        >
                                                            {ageDays} hari
                                                        </Badge>
                                                    )}
                                                    {(task.attachment_path || task.resolution_attachment_path) && (
                                                        <div className="flex items-center gap-1.5 border-l border-border/60 pl-2">
                                                            {task.attachment_path && (
                                                                <span
                                                                    title="Ada foto bukti komplain"
                                                                    className="inline-flex h-4 w-4 items-center justify-center"
                                                                >
                                                                    <Paperclip className="h-3 w-3 shrink-0 text-muted-foreground" />
                                                                    <span className="sr-only">Ada foto bukti komplain</span>
                                                                </span>
                                                            )}
                                                            {task.resolution_attachment_path && (
                                                                <span
                                                                    title="Ada dokumentasi penyelesaian"
                                                                    className="inline-flex h-4 w-4 items-center justify-center"
                                                                >
                                                                    <ImageIcon className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                                                                    <span className="sr-only">Ada dokumentasi penyelesaian</span>
                                                                </span>
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                                <span
                                                    className="ml-auto flex min-w-0 max-w-full items-center gap-1 overflow-hidden whitespace-nowrap"
                                                    title={`${latestAudit.label} ${displayNameFor(latestAudit.email, userNames)}`}
                                                >
                                                    <LatestAuditIcon
                                                        className="h-3 w-3 shrink-0"
                                                        aria-label={latestAudit.label}
                                                    />
                                                    <span className="truncate">
                                                        <span className="font-medium text-foreground">
                                                            {displayNameFor(latestAudit.email, userNames)}
                                                        </span>
                                                        {latestAudit.at ? ` · ${formatDateShort(latestAudit.at)}` : ""}
                                                    </span>
                                                </span>
                                            </div>
                                        </div>
                                    )
                                })}

                                {column.length === 0 && (
                                    <p className="rounded-lg border border-dashed border-border/70 px-3 py-6 text-center text-xs text-muted-foreground">
                                        {status.id === "todo" ? "Belum ada komplain" : "Kosong"}
                                    </p>
                                )}

                                {column.length > PAGE_SIZE && (
                                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 px-1 pt-2">
                                        <p className="text-[11px] tabular-nums text-muted-foreground">
                                            {paged.startIndex + 1}–{paged.endIndex} dari{" "}
                                            {formatNumber(column.length)}
                                        </p>
                                        <div className="flex items-center gap-1">
                                            <Button
                                                variant="outline"
                                                size="icon-sm"
                                                className="h-9 w-9 bg-card sm:h-8 sm:w-8"
                                                aria-label={`Halaman ${status.label} sebelumnya`}
                                                disabled={paged.page <= 1}
                                                onClick={() =>
                                                    setPages((prev) => ({
                                                        ...prev,
                                                        [status.id]: Math.max(1, paged.page - 1),
                                                    }))
                                                }
                                            >
                                                <ChevronLeft className="h-3.5 w-3.5" />
                                            </Button>
                                            <span className="min-w-10 text-center text-[11px] tabular-nums text-muted-foreground">
                                                {paged.page}/{paged.pageCount}
                                            </span>
                                            <Button
                                                variant="outline"
                                                size="icon-sm"
                                                className="h-9 w-9 bg-card sm:h-8 sm:w-8"
                                                aria-label={`Halaman ${status.label} berikutnya`}
                                                disabled={paged.page >= paged.pageCount}
                                                onClick={() =>
                                                    setPages((prev) => ({
                                                        ...prev,
                                                        [status.id]: Math.min(paged.pageCount, paged.page + 1),
                                                    }))
                                                }
                                            >
                                                <ChevronRight className="h-3.5 w-3.5" />
                                            </Button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </section>
                    )
                })}
            </div>

            {sheetOpen && (
                <TaskSheet
                    task={editing}
                    initialStatus={initialStatus}
                    onClose={() => setSheetOpen(false)}
                    onSave={saveTask}
                    onDelete={removeTask}
                    canDelete={
                        editing
                            ? canDeleteAll ||
                              (!!userEmail &&
                                  editing.created_by?.toLowerCase() === userEmail.toLowerCase())
                            : false
                    }
                    salesOptions={salesOptions}
                    plateOptions={plateOptions}
                    userNames={userNames}
                />
            )}
        </div>
    )
}

interface TaskSheetProps {
    task: Task | null
    /** Status yang langsung terpilih saat dialog dibuka (mis. dari drop ke Selesai). */
    initialStatus?: TaskStatus | null
    onClose: () => void
    onSave: (input: TaskInput, target: Task | null) => Promise<string | null>
    onDelete: (task: Task) => Promise<string | null>
    /** Hanya pembuat komplain atau admin yang boleh menghapus. */
    canDelete: boolean
    /** Daftar sales dari tabel `salesman` */
    salesOptions: { nik: string; nama: string }[]
    /** Daftar nopol dari tabel `equipment` */
    plateOptions: string[]
    /** email → display_name untuk atribusi di modal. */
    userNames: Record<string, string>
}

/**
 * Modal form komplain. Di-mount hanya saat dibuka (lihat TaskBoard), jadi
 * state-nya selalu mulai dari data yang sedang diedit — tanpa effect
 * sinkronisasi yang rawan nilai basi.
 */
function TaskSheet({ task, initialStatus, onClose, onSave, onDelete, canDelete, salesOptions, plateOptions, userNames }: TaskSheetProps) {
    const [title, setTitle] = useState(task?.title ?? "")
    const [description, setDescription] = useState(task?.description ?? "")
    const [status, setStatus] = useState<TaskStatus>(
        normalizeTaskStatus(initialStatus ?? task?.status ?? "todo"),
    )
    const [salesName, setSalesName] = useState(task?.sales_name ?? "")
    const [licensePlate, setLicensePlate] = useState(task?.license_plate ?? "")
    const [deliveryNo, setDeliveryNo] = useState((task?.delivery_no ?? "").toUpperCase())
    const [freightOrder, setFreightOrder] = useState(task?.freight_order ?? "")
    const [customerNo, setCustomerNo] = useState(task?.customer_no ?? "")
    const [attachmentFiles, setAttachmentFiles] = useState<File[]>([])
    const [existingAttachmentUrls, setExistingAttachmentUrls] = useState<Record<string, string>>({})
    const [removedAttachmentPaths, setRemovedAttachmentPaths] = useState<string[]>([])
    const [resolutionFiles, setResolutionFiles] = useState<File[]>([])
    const [existingResolutionUrls, setExistingResolutionUrls] = useState<Record<string, string>>({})
    const [removedResolutionPaths, setRemovedResolutionPaths] = useState<string[]>([])
    const [isSaving, setIsSaving] = useState(false)
    const [confirmDelete, setConfirmDelete] = useState(false)
    const [error, setError] = useState<string | null>(null)

    /** Pelanggan yang dipilih/terdeteksi — nama toko hanya ditampilkan, bukan input. */
    const [pickedCustomer, setPickedCustomer] = useState<{ id: string; name: string } | null>(null)

    const storedAttachmentPaths = useMemo(
        () => parseTaskAttachmentPaths(task?.attachment_path),
        [task?.attachment_path],
    )
    const storedResolutionPaths = useMemo(
        () => parseTaskAttachmentPaths(task?.resolution_attachment_path),
        [task?.resolution_attachment_path],
    )
    const keptAttachmentPaths = useMemo(
        () => storedAttachmentPaths.filter((path) => !removedAttachmentPaths.includes(path)),
        [storedAttachmentPaths, removedAttachmentPaths],
    )
    const keptResolutionPaths = useMemo(
        () => storedResolutionPaths.filter((path) => !removedResolutionPaths.includes(path)),
        [storedResolutionPaths, removedResolutionPaths],
    )
    const resolutionDocumentCount = keptResolutionPaths.length + resolutionFiles.length

    // Lampiran lama ada di bucket privat, jadi semua path diminta signed URL.
    useEffect(() => {
        if (storedAttachmentPaths.length === 0) {
            setExistingAttachmentUrls({})
            return
        }
        let cancelled = false
        void Promise.all(
            storedAttachmentPaths.map(async (path) => {
                try {
                    const { url } = await attachmentApi<{ url?: string }>({ action: "view", path })
                    return url ? ([path, url] as const) : null
                } catch {
                    return null
                }
            }),
        ).then((entries) => {
            if (cancelled) return
            const next: Record<string, string> = {}
            for (const entry of entries) {
                if (entry) next[entry[0]] = entry[1]
            }
            setExistingAttachmentUrls(next)
        })
        return () => {
            cancelled = true
        }
    }, [storedAttachmentPaths])

    useEffect(() => {
        if (storedResolutionPaths.length === 0) {
            setExistingResolutionUrls({})
            return
        }
        let cancelled = false
        void Promise.all(
            storedResolutionPaths.map(async (path) => {
                try {
                    const { url } = await attachmentApi<{ url?: string }>({ action: "view", path })
                    return url ? ([path, url] as const) : null
                } catch {
                    return null
                }
            }),
        ).then((entries) => {
            if (cancelled) return
            const next: Record<string, string> = {}
            for (const entry of entries) {
                if (entry) next[entry[0]] = entry[1]
            }
            setExistingResolutionUrls(next)
        })
        return () => {
            cancelled = true
        }
    }, [storedResolutionPaths])

    const removeAttachmentFile = (index: number) => {
        setAttachmentFiles((prev) => prev.filter((_, i) => i !== index))
    }

    const removeExistingAttachment = (path: string) => {
        setRemovedAttachmentPaths((prev) => (prev.includes(path) ? prev : [...prev, path]))
    }

    const removeResolutionFile = (index: number) => {
        setResolutionFiles((prev) => prev.filter((_, i) => i !== index))
    }

    const removeExistingResolution = (path: string) => {
        setRemovedResolutionPaths((prev) => (prev.includes(path) ? prev : [...prev, path]))
    }

    const handleAttachmentChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files ?? [])
        if (files.length === 0) return
        for (const file of files) {
            if (!attachmentMime(file)) {
                setError(`${file.name} bukan gambar PNG atau JPEG.`)
                e.target.value = ""
                return
            }
            if (file.size > TASK_ATTACHMENT_MAX_BYTES) {
                setError(`Ukuran ${file.name} melebihi 5 MB.`)
                e.target.value = ""
                return
            }
        }
        setError(null)
        setAttachmentFiles((prev) => [...prev, ...files])
        e.target.value = ""
    }

    const handleResolutionChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files ?? [])
        if (files.length === 0) return
        for (const file of files) {
            if (!attachmentMime(file)) {
                setError(`${file.name} bukan gambar PNG atau JPEG.`)
                e.target.value = ""
                return
            }
            if (file.size > TASK_ATTACHMENT_MAX_BYTES) {
                setError(`Ukuran ${file.name} melebihi 5 MB.`)
                e.target.value = ""
                return
            }
        }
        setError(null)
        setResolutionFiles((prev) => [...prev, ...files])
        e.target.value = ""
    }
    const [customerSuggestions, setCustomerSuggestions] = useState<Suggestion[]>([])
    const [customerSearching, setCustomerSearching] = useState(false)
    const [customerSearchFailed, setCustomerSearchFailed] = useState(false)

    const salesSuggestions = useMemo<Suggestion[]>(() => {
        const q = salesName.trim().toLowerCase()
        return salesOptions
            .filter((sales) => !q || sales.nama.toLowerCase().includes(q) || sales.nik.includes(q))
            .slice(0, 8)
            .map((sales) => ({ key: sales.nik || sales.nama, label: sales.nama, hint: sales.nik }))
    }, [salesOptions, salesName])

    const plateSuggestions = useMemo<Suggestion[]>(() => {
        const q = licensePlate.trim().toLowerCase()
        return plateOptions
            .filter((plate) => !q || plate.toLowerCase().includes(q))
            .slice(0, 8)
            .map((plate) => ({ key: plate, label: plate }))
    }, [plateOptions, licensePlate])

    // Nama toko untuk nomor pelanggan yang sudah tersimpan (mode edit).
    useEffect(() => {
        const raw = task?.customer_no?.trim()
        if (!raw || !/^\d+$/.test(raw)) return
        let cancelled = false
        supabase
            .from("customers_ringkas")
            .select("customer_name")
            .eq("customer_id", Number(raw))
            .maybeSingle()
            .then(({ data }) => {
                if (!cancelled && data?.customer_name) {
                    setPickedCustomer({ id: raw, name: String(data.customer_name) })
                }
            })
        return () => {
            cancelled = true
        }
    }, [task?.customer_no])

    // Cari nama toko dari nomor pelanggan yang sedang diketik.
    useEffect(() => {
        const q = customerNo.trim()
        if ((pickedCustomer && q === pickedCustomer.id) || q.length < 2) {
            setCustomerSuggestions([])
            setCustomerSearching(false)
            setCustomerSearchFailed(false)
            return
        }
        let cancelled = false
        setCustomerSearching(true)
        const timer = setTimeout(async () => {
            try {
                const clean = q.replace(/[%,()*]/g, " ").trim()
                const numeric = /^\d+$/.test(q)
                const filters = [
                    numeric ? `customer_id.eq.${q}` : null,
                    clean ? `customer_name.ilike.%${clean}%` : null,
                ]
                    .filter(Boolean)
                    .join(",")
                if (!filters) {
                    setCustomerSuggestions([])
                    setCustomerSearching(false)
                    return
                }
                const { data, error } = await supabase
                    .from("customers_ringkas")
                    .select("customer_id,customer_name")
                    .or(filters)
                    .order("customer_name", { ascending: true })
                    .limit(8)
                if (cancelled) return
                if (error) {
                    setCustomerSuggestions([])
                    setCustomerSearchFailed(true)
                } else {
                    setCustomerSearchFailed(false)
                    setCustomerSuggestions(
                        (data ?? [])
                            .map((row: any) => ({
                                key: String(row.customer_id),
                                label: String(row.customer_name ?? ""),
                                hint: `#${row.customer_id}`,
                            }))
                            .filter((row) => row.label),
                    )
                }
            } catch {
                if (!cancelled) {
                    setCustomerSuggestions([])
                    setCustomerSearchFailed(true)
                }
            } finally {
                if (!cancelled) setCustomerSearching(false)
            }
        }, 300)
        return () => {
            cancelled = true
            clearTimeout(timer)
        }
    }, [customerNo, pickedCustomer])

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault()
        const cleanTitle = title.trim()
        const cleanSales = salesName.trim()
        if (!cleanTitle) {
            setError("Isi dulu apa yang dikomplain.")
            return
        }
        if (!cleanSales) {
            setError("Nama sales wajib diisi supaya komplain bisa ditelusuri.")
            return
        }
        const cleanCustomer = customerNo.trim()
        if (cleanCustomer && !/^\d+$/.test(cleanCustomer)) {
            setError("ID pelanggan harus berupa angka — pilih dari daftar yang muncul.")
            return
        }
        const nextAttachmentPaths = [...keptAttachmentPaths]
        const nextResolutionPaths = [...keptResolutionPaths]

        // Dokumentasi penyelesaian adalah syarat status Selesai. Lampiran lama
        // yang masih tersimpan tetap dihitung; kalau dihapus, wajib ganti baru.
        if (status === "done" && nextResolutionPaths.length === 0 && resolutionFiles.length === 0) {
            setError(TASK_RESOLUTION_REQUIRED_MESSAGE)
            return
        }

        setIsSaving(true)
        setError(null)
        const uploadedPaths: string[] = []

        for (const file of attachmentFiles) {
            const result = await uploadTaskAttachment(file)
            if ("error" in result) {
                for (const path of uploadedPaths) void removeR2Attachment(path)
                setError(result.error)
                setIsSaving(false)
                return
            }
            uploadedPaths.push(result.path)
            // Path upload baru di depan agar trigger lama yang hanya memeriksa
            // awalan kolom tetap menerima penambahan foto pada task bersama.
            nextAttachmentPaths.unshift(result.path)
        }

        for (const file of resolutionFiles) {
            const result = await uploadTaskAttachment(file)
            if ("error" in result) {
                // Jangan tinggalkan lampiran yang sudah terlanjur upload.
                for (const path of uploadedPaths) void removeR2Attachment(path)
                setError(result.error)
                setIsSaving(false)
                return
            }
            uploadedPaths.push(result.path)
            nextResolutionPaths.unshift(result.path)
        }

        const saveError = await onSave(
            {
                title: cleanTitle,
                description: description.trim() || null,
                status,
                sales_name: cleanSales,
                license_plate: licensePlate.trim() || null,
                delivery_no: deliveryNo.trim().toUpperCase() || null,
                freight_order: freightOrder.trim() || null,
                customer_no: cleanCustomer || null,
                attachment_path: serializeTaskAttachmentPaths(nextAttachmentPaths),
                resolution_attachment_path: serializeTaskAttachmentPaths(nextResolutionPaths),
            },
            task,
        )
        if (saveError) {
            // Jangan tinggalkan file yatim kalau penyimpanan baris gagal.
            for (const path of uploadedPaths) void removeR2Attachment(path)
            setIsSaving(false)
            setError(saveError)
            return
        }

        // Hapus objek lama yang diganti/dilepas setelah baris tersimpan.
        const keptPaths = new Set([...nextAttachmentPaths, ...nextResolutionPaths])
        for (const oldPath of [...storedAttachmentPaths, ...storedResolutionPaths]) {
            if (!keptPaths.has(oldPath)) void removeR2Attachment(oldPath)
        }
        onClose()
    }

    const handleDelete = async () => {
        if (!task || !canDelete) return
        if (!confirmDelete) {
            setConfirmDelete(true)
            return
        }
        setIsSaving(true)
        setError(null)
        const deleteError = await onDelete(task)
        setIsSaving(false)
        if (deleteError) setError(deleteError)
        else onClose()
    }

    return (
        <Sheet open onOpenChange={(open) => { if (!open) onClose() }}>
            <SheetContent
                side="right"
                className="flex w-full max-w-none flex-col gap-0 overflow-hidden border-l bg-background p-0 sm:max-w-2xl"
            >
                <SheetHeader className="shrink-0 border-b border-border/60 px-5 py-4 pr-12 text-left">
                    <SheetTitle className="text-sm font-medium tracking-tight">
                        {task ? "Ubah komplain" : "Komplain baru"}
                    </SheetTitle>
                    <SheetDescription className="sr-only">
                        Detail dan formulir komplain pengiriman.
                    </SheetDescription>
                </SheetHeader>

                <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
                    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                        <div className="space-y-6">
                            <section aria-label="Komplain" className="space-y-4">
                                <div className="space-y-1.5">
                                    <Label htmlFor="task-title" className="text-[11px] font-medium text-muted-foreground">
                                        Apa yang dikomplain
                                    </Label>
                                    <Textarea
                                        id="task-title"
                                        value={title}
                                        onChange={(e) => setTitle(e.target.value)}
                                        rows={3}
                                        autoFocus
                                        className="rounded-sm"
                                    />
                                </div>

                                <div className="space-y-1.5">
                                    <Label className="text-[11px] font-medium text-muted-foreground">
                                        Umur tiket
                                    </Label>
                                    <Badge
                                        variant="outline"
                                        className={cn(
                                            "w-fit",
                                            ticketAgeClass(task ? ticketAgeLevel(task) : "fresh"),
                                        )}
                                    >
                                        <Clock className="h-2.5 w-2.5" />
                                        {task
                                            ? task.status === "done"
                                                ? "Selesai"
                                                : ticketAgeLabel(task)
                                            : "Hari ini"}
                                    </Badge>
                                    <p className="max-w-md text-[11px] leading-relaxed text-muted-foreground">
                                        Prioritas mengikuti umur tiket: perlu FU setelah {ESCALATION_DAYS} hari,
                                        terlambat setelah {OVERDUE_DAYS} hari. Tidak ada prioritas manual.
                                    </p>
                                </div>
                            </section>

                            <section aria-label="Lampiran" className="space-y-4 border-t border-border/60 pt-5">
                                <div className="space-y-1.5">
                                    <Label htmlFor="task-attachment" className="text-[11px] font-medium text-muted-foreground">
                                        Foto bukti komplain
                                    </Label>
                                    <Input
                                        id="task-attachment"
                                        type="file"
                                        accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                                        multiple
                                        onChange={handleAttachmentChange}
                                        className="cursor-pointer rounded-sm file:mr-3 file:rounded-sm file:border-0 file:bg-muted file:px-2 file:py-1 file:text-xs file:font-medium"
                                    />
                                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                                        Bisa pilih lebih dari satu foto. PNG atau JPEG, maksimal 5 MB
                                        per file.
                                    </p>
                                </div>

                                {keptAttachmentPaths.length > 0 && (
                                    <div className="space-y-1.5">
                                        <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                                            {formatNumber(keptAttachmentPaths.length)} foto tersimpan
                                        </p>
                                        <ul className="divide-y divide-border/60 overflow-hidden rounded-sm border border-border/70">
                                            {keptAttachmentPaths.map((path, index) => (
                                                <li
                                                    key={path}
                                                    className="flex items-center justify-between gap-2 bg-muted/20 px-2.5 py-2"
                                                >
                                                    {existingAttachmentUrls[path] ? (
                                                        <a
                                                            href={existingAttachmentUrls[path]}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground hover:underline"
                                                        >
                                                            <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                                                            <span className="truncate">Lihat foto {index + 1}</span>
                                                        </a>
                                                    ) : (
                                                        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                                                            <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                                                            <span className="truncate">Foto tersimpan {index + 1}</span>
                                                        </span>
                                                    )}
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="sm"
                                                        className="h-7 shrink-0 gap-1 rounded-sm px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                                                        onClick={() => removeExistingAttachment(path)}
                                                    >
                                                        <X className="h-3 w-3" /> Hapus
                                                    </Button>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {attachmentFiles.length > 0 && (
                                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                                        {attachmentFiles.map((file, index) => (
                                            <div
                                                key={`${file.name}-${file.lastModified}-${index}`}
                                                className="overflow-hidden rounded-sm border bg-muted/30"
                                            >
                                                <LocalAttachmentPreview
                                                    file={file}
                                                    alt={`Pratinjau lampiran ${index + 1}`}
                                                />
                                                <div className="flex items-center gap-1 border-t px-2 py-1.5">
                                                    <span className="min-w-0 flex-1 truncate text-[10px] text-muted-foreground">
                                                        {file.name}
                                                    </span>
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="icon-sm"
                                                        aria-label={`Hapus ${file.name}`}
                                                        className="h-6 w-6 rounded-sm text-destructive hover:bg-destructive/10 hover:text-destructive"
                                                        onClick={() => removeAttachmentFile(index)}
                                                    >
                                                        <X className="h-3 w-3" />
                                                    </Button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}

                                {removedAttachmentPaths.length > 0 && (
                                    <p className="text-[11px] text-muted-foreground">
                                        {formatNumber(removedAttachmentPaths.length)} foto lama akan
                                        dihapus saat Simpan.
                                    </p>
                                )}
                            </section>

                            <section aria-label="Identitas pengiriman" className="space-y-4 border-t border-border/60 pt-5">
                                <div className="grid gap-4 sm:grid-cols-2">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="task-sales" className="text-[11px] font-medium text-muted-foreground">
                                            Nama sales
                                        </Label>
                                        <SuggestField
                                            id="task-sales"
                                            value={salesName}
                                            onValueChange={setSalesName}
                                            onSelect={(sales) => setSalesName(sales.label)}
                                            suggestions={salesSuggestions}
                                            emptyText={
                                                salesOptions.length === 0
                                                    ? "Daftar sales belum termuat"
                                                    : "Sales tidak ditemukan"
                                            }
                                            className="rounded-sm"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="task-plate" className="text-[11px] font-medium text-muted-foreground">
                                            No. plat mobil
                                        </Label>
                                        <SuggestField
                                            id="task-plate"
                                            value={licensePlate}
                                            onValueChange={setLicensePlate}
                                            onSelect={(plate) => setLicensePlate(plate.label)}
                                            suggestions={plateSuggestions}
                                            emptyText={
                                                plateOptions.length === 0
                                                    ? "Daftar nopol belum termuat"
                                                    : "Nopol tidak ditemukan"
                                            }
                                            className="rounded-sm"
                                        />
                                    </div>
                                </div>

                                <div className="grid gap-4 sm:grid-cols-2">
                                    <div className="space-y-1.5">
                                        <Label htmlFor="task-delivery" className="text-[11px] font-medium text-muted-foreground">
                                            No. delivery
                                        </Label>
                                        <Input
                                            id="task-delivery"
                                            value={deliveryNo}
                                            autoCapitalize="characters"
                                            spellCheck={false}
                                            onChange={(e) => setDeliveryNo(e.target.value.toUpperCase())}
                                            className="rounded-sm"
                                        />
                                    </div>
                                    <div className="space-y-1.5">
                                        <Label htmlFor="task-fo" className="text-[11px] font-medium text-muted-foreground">
                                            No. freight order
                                        </Label>
                                        <Input
                                            id="task-fo"
                                            value={freightOrder}
                                            onChange={(e) => setFreightOrder(e.target.value)}
                                            className="rounded-sm"
                                        />
                                    </div>
                                </div>

                                <div className="space-y-1.5">
                                    <Label htmlFor="task-customer-no" className="text-[11px] font-medium text-muted-foreground">
                                        ID pelanggan
                                    </Label>
                                    <SuggestField
                                        id="task-customer-no"
                                        value={customerNo}
                                        onValueChange={(value) => {
                                            setCustomerNo(value)
                                            setPickedCustomer(null)
                                        }}
                                        onSelect={(customer) => {
                                            setCustomerNo(customer.key)
                                            setPickedCustomer({ id: customer.key, name: customer.label })
                                            setCustomerSuggestions([])
                                        }}
                                        suggestions={customerSuggestions}
                                        loading={customerSearching}
                                        emptyText={
                                            customerSearchFailed
                                                ? "Gagal memuat data pelanggan"
                                                : "Pelanggan tidak ditemukan"
                                        }
                                        className="rounded-sm"
                                    />
                                    {pickedCustomer && (
                                        <p className="text-[11px] text-muted-foreground">
                                            Toko: {pickedCustomer.name}
                                        </p>
                                    )}
                                </div>
                            </section>

                            <section aria-label="Tindakan" className="space-y-4 border-t border-border/60 pt-5">
                    {task && (
                        <div className="space-y-1.5">
                            <Label className="text-[11px] font-medium text-muted-foreground">
                                Status
                            </Label>
                            <div className="grid min-w-0 grid-cols-2 gap-2">
                                {TASK_STATUSES.map((s) => {
                                    const Icon = STATUS_ICON[s.id]
                                    return (
                                        <Button
                                            key={s.id}
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            aria-pressed={status === s.id}
                                            className={cn(
                                                "h-auto min-h-8 min-w-0 justify-start gap-1.5 whitespace-normal rounded-sm px-2 py-1.5 text-left text-xs leading-tight [overflow-wrap:anywhere]",
                                                status === s.id
                                                    ? "border-primary bg-primary text-primary-foreground hover:bg-primary/90 hover:text-primary-foreground"
                                                    : "bg-card text-muted-foreground hover:bg-muted",
                                            )}
                                            onClick={() => setStatus(s.id)}
                                        >
                                            <Icon className="h-3.5 w-3.5 shrink-0" />
                                            {s.label}
                                        </Button>
                                    )
                                })}
                            </div>
                            {status === "done" && resolutionDocumentCount === 0 && (
                                <p className="text-xs text-destructive">
                                    Dokumentasi penyelesaian wajib diunggah di bagian bawah form.
                                </p>
                            )}
                        </div>
                    )}

                    <div className="space-y-1.5">
                        <Label htmlFor="task-description" className="text-[11px] font-medium text-muted-foreground">
                            Catatan tindakan
                        </Label>
                        <Textarea
                            id="task-description"
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            rows={2}
                            className="rounded-sm"
                        />
                    </div>

                    {task && (
                        <div className="space-y-1 rounded-sm border border-border/60 bg-muted/20 px-3 py-2 text-[11px] leading-relaxed text-muted-foreground">
                            <p
                                className="flex items-start gap-1.5"
                                title={`Dibuat oleh ${displayNameFor(task.created_by, userNames)}`}
                            >
                                <UserPlus className="mt-0.5 h-3 w-3 shrink-0" aria-label="Dibuat oleh" />
                                <span>
                                    <span className="font-medium text-foreground">
                                        {displayNameFor(task.created_by, userNames)}
                                    </span>
                                    {task.created_at ? ` · ${formatDateTimeWIB(task.created_at)}` : ""}
                                </span>
                            </p>
                            {task.followed_up_by && (
                                <p
                                    className="flex items-start gap-1.5"
                                    title={`Diproses oleh ${displayNameFor(task.followed_up_by, userNames)}`}
                                >
                                    <User className="mt-0.5 h-3 w-3 shrink-0" aria-label="Diproses oleh" />
                                    <span>
                                        <span className="font-medium text-foreground">
                                            {displayNameFor(task.followed_up_by, userNames)}
                                        </span>
                                        {task.followed_up_at ? ` · ${formatDateTimeWIB(task.followed_up_at)}` : ""}
                                    </span>
                                </p>
                            )}
                            {task.resolved_by && (
                                <p
                                    className="flex items-start gap-1.5"
                                    title={`Diselesaikan oleh ${displayNameFor(task.resolved_by, userNames)}`}
                                >
                                    <UserCheck className="mt-0.5 h-3 w-3 shrink-0" aria-label="Diselesaikan oleh" />
                                    <span>
                                        <span className="font-medium text-foreground">
                                            {displayNameFor(task.resolved_by, userNames)}
                                        </span>
                                        {task.resolved_at ? ` · ${formatDateTimeWIB(task.resolved_at)}` : ""}
                                    </span>
                                </p>
                            )}
                        </div>
                    )}

                            </section>

                            <section aria-label="Dokumentasi penyelesaian" className="space-y-4 border-t border-border/60 pt-5">
                                <div className="space-y-1.5">
                                    <Label htmlFor="task-resolution-attachment" className="text-[11px] font-medium text-muted-foreground">
                                        Dokumentasi penyelesaian
                                        {status === "done" && (
                                            <span aria-hidden className="text-destructive">*</span>
                                        )}
                                    </Label>
                                    <Input
                                        id="task-resolution-attachment"
                                        type="file"
                                        accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                                        multiple
                                        aria-required={status === "done"}
                                        onChange={handleResolutionChange}
                                        className="cursor-pointer rounded-sm file:mr-3 file:rounded-sm file:border-0 file:bg-muted file:px-2 file:py-1 file:text-xs file:font-medium"
                                    />
                                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                                        {status === "done"
                                            ? "Wajib diunggah saat status Selesai."
                                            : "Opsional, jadi wajib begitu status diubah ke Selesai."}{" "}
                                        Bisa pilih lebih dari satu foto, maksimal 5 MB per file.
                                    </p>
                                </div>

                                {keptResolutionPaths.length > 0 && (
                                    <div className="space-y-1.5">
                                        <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
                                            {formatNumber(keptResolutionPaths.length)} dokumentasi tersimpan
                                        </p>
                                        <ul className="divide-y divide-border/60 overflow-hidden rounded-sm border border-border/70">
                                            {keptResolutionPaths.map((path, index) => (
                                                <li
                                                    key={path}
                                                    className="flex items-center justify-between gap-2 bg-muted/20 px-2.5 py-2"
                                                >
                                                    {existingResolutionUrls[path] ? (
                                                        <a
                                                            href={existingResolutionUrls[path]}
                                                            target="_blank"
                                                            rel="noopener noreferrer"
                                                            className="inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground hover:underline"
                                                        >
                                                            <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                                                            <span className="truncate">Lihat dokumentasi {index + 1}</span>
                                                        </a>
                                                    ) : (
                                                        <span className="inline-flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
                                                            <ImageIcon className="h-3.5 w-3.5 shrink-0" />
                                                            <span className="truncate">Dokumentasi tersimpan {index + 1}</span>
                                                        </span>
                                                    )}
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="sm"
                                                        className="h-7 shrink-0 gap-1 rounded-sm px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                                                        onClick={() => removeExistingResolution(path)}
                                                    >
                                                        <X className="h-3 w-3" /> Hapus
                                                    </Button>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                )}

                                {resolutionFiles.length > 0 && (
                                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                                        {resolutionFiles.map((file, index) => (
                                            <div
                                                key={`${file.name}-${file.lastModified}-${index}`}
                                                className="overflow-hidden rounded-sm border bg-muted/30"
                                            >
                                                <LocalAttachmentPreview
                                                    file={file}
                                                    alt={`Pratinjau dokumentasi ${index + 1}`}
                                                />
                                                <div className="flex items-center gap-1 border-t px-2 py-1.5">
                                                    <span className="min-w-0 flex-1 truncate text-[10px] text-muted-foreground">
                                                        {file.name}
                                                    </span>
                                                    <Button
                                                        type="button"
                                                        variant="ghost"
                                                        size="icon-sm"
                                                        aria-label={`Hapus ${file.name}`}
                                                        className="h-6 w-6 rounded-sm text-destructive hover:bg-destructive/10 hover:text-destructive"
                                                        onClick={() => removeResolutionFile(index)}
                                                    >
                                                        <X className="h-3 w-3" />
                                                    </Button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}

                                {removedResolutionPaths.length > 0 && (
                                    <p className="text-[11px] text-muted-foreground">
                                        {formatNumber(removedResolutionPaths.length)} dokumentasi lama
                                        akan dihapus saat Simpan.
                                    </p>
                                )}
                            </section>
                        </div>
                    </div>

                    {error && (
                        <p aria-live="polite" className="min-w-0 break-words px-5 pb-2 text-xs text-destructive">
                            {error}
                        </p>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 bg-muted/10 px-5 py-3">
                        {task && canDelete ? (
                            <Button
                                type="button"
                                variant="ghost"
                                className="rounded-sm text-destructive hover:bg-destructive/10 hover:text-destructive"
                                onClick={() => void handleDelete()}
                                disabled={isSaving}
                            >
                                {confirmDelete ? "Yakin hapus?" : "Hapus"}
                            </Button>
                        ) : (
                            <span />
                        )}
                        <div className="ml-auto flex gap-2">
                            <Button type="button" variant="outline" className="rounded-sm" onClick={onClose} disabled={isSaving}>
                                Batal
                            </Button>
                            <Button type="submit" className="rounded-sm" disabled={isSaving}>
                                {isSaving ? "Menyimpan…" : "Simpan"}
                            </Button>
                        </div>
                    </div>
                </form>
            </SheetContent>
        </Sheet>
    )
}
