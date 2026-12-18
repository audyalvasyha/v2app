"use client"

import React, { memo, useEffect, useMemo, useState } from "react"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { OutboundPageSkeleton } from "@/components/molecules/view-skeleton"
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from "@/components/ui/select"
import {
    Pagination,
    PaginationContent,
    PaginationItem,
    PaginationNext,
    PaginationPrevious,
} from "@/components/ui/pagination"
import {
    ArrowUpDown,
    ChevronDown,
    ChevronUp,
    Clock3,
    Download,
    Moon,
    Send,
    Truck,
    X,
} from "lucide-react"
import { FilterToolbar } from "@/components/molecules/filter-toolbar"
import { FilterChips } from "@/components/molecules/filter-chips"
import { StatTile } from "@/components/molecules/stat-tile"
import { cn } from "@/lib/utils"
import { APP_TIMEZONE, formatNumber } from "@/lib/format"
import {
    durationMinutesFromTimestamps,
    durationSecondsFromTimestamps,
    elapsedHoursSince,
    elapsedSecondsSince,
    formatClockDuration,
    formatClockDurationShort,
    formatDuration,
    isOutboundOvernight,
    outboundStatus,
    OUTBOUND_LATE_HOURS,
    type OutboundStatus,
} from "@/lib/outbound-status"

interface OutboundTableProps {
    /** Baris `armada_outbound` hasil query halaman induk (sudah terfilter tanggal) */
    outbounds: any[]
    /** Baris tanpa jam_out & jam_in pada rentang tanggal aktif — untuk tile belum scan out */
    pendingOutbounds: any[]
    /** `expected_departure` (YYYY-MM-DD) dari pre_arrival_tasks sudah menempel di tiap baris */
    isLoading: boolean
    error: string | null
    /** Rentang tanggal aktif — dikirim dari halaman induk (sumber fetch) */
    dateFrom: string
    dateTo: string
    onDateRangeChange: (from: string, to: string) => void
    /** True saat halaman induk sedang menjalankan ulang fetch rentang baru */
    isFetching: boolean
}

type SortKey = "createdDesc" | "createdAsc" | "orderAsc" | "orderDesc"
type StatusFilter = "all" | OutboundStatus | "menginap"

const STATUS_FILTERS: { id: StatusFilter; label: string }[] = [
    { id: "all", label: "Semua" },
    { id: "berjalan", label: "Berjalan" },
    { id: "menginap", label: "Menginap" },
    { id: "selesai", label: "Selesai" },
]

const PAGE_SIZE_OPTIONS = [10, 25, 50]

const COLUMN_COUNT = 7

function toTime(value: string | null | undefined): number {
    if (!value) return 0
    const t = new Date(value).getTime()
    return Number.isNaN(t) ? 0 : t
}

/** freight_order dipakai sebagai id baris; dicadangkan bila kosong */
function rowKey(row: any, index: number): string {
    if (row.freight_order != null) return `fo-${row.freight_order}-${index}`
    if (row.created_at) return `ca-${row.created_at}-${index}`
    return `idx-${index}`
}

/** "3200409499" → "3200409499" (tanpa pemisah — tampil apa adanya) */
function formatFreightOrder(value: any): string {
    if (value == null) return "—"
    return String(value)
}

/**
 * "14:30" — jam:menit untuk kolom `jam_out` / `jam_in`.
 *
 * Nilai di database sudah tersimpan dalam waktu Asia/Jakarta, jadi klien
 * TIDAK lagi menggeser +7 jam — penggeseran itu membuat jam tampil 7 jam
 * lebih maju dari nilai aslinya. Dua bentuk nilai tetap ditangani:
 *  - ada penanda zona ("...T07:11:00+07:00" / "...Z") → konversi resmi ke
 *    Asia/Jakarta, aman lintas zona;
 *  - tanpa penanda zona ("...T07:11:00") → angka di dalam string dipakai
 *    apa adanya sebagai waktu Jakarta.
 */
function formatJam(value: string | null | undefined): string {
    const s = value == null ? "" : String(value).trim()
    if (!s) return "—"

    if (/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(s)) {
        const d = new Date(s)
        if (Number.isNaN(d.getTime())) return "—"
        const parts = new Intl.DateTimeFormat("en-GB", {
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
            timeZone: APP_TIMEZONE,
        }).formatToParts(d)
        const h = parts.find((p) => p.type === "hour")?.value ?? "00"
        const m = parts.find((p) => p.type === "minute")?.value ?? "00"
        return `${h}:${m}`
    }

    // Tanpa penanda zona: jam:menit di dalam string sudah waktu Jakarta.
    const match = /(\d{1,2}):(\d{2})/.exec(s)
    return match ? `${match[1].padStart(2, "0")}:${match[2]}` : "—"
}

/**
 * "2026-11-04 00:00:00" — tanggal + jam waktu Jakarta (WIB, UTC+7) untuk export.
 * Nilai ber-zona ("Z" / "+00:00" / "+07:00") dikonversi ke Asia/Jakarta;
 * nilai tanpa zona dipakai apa adanya sebagai waktu Jakarta (sama seperti formatJam).
 */
function formatWaktuWIB(value: string | null | undefined): string {
    const s = value == null ? "" : String(value).trim()
    if (!s) return ""

    if (/(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(s)) {
        const d = new Date(s)
        if (Number.isNaN(d.getTime())) return ""
        const parts = new Intl.DateTimeFormat("en-CA", {
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23",
            timeZone: APP_TIMEZONE,
        }).formatToParts(d)
        const get = (type: string) => parts.find((p) => p.type === type)?.value ?? ""
        return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}:${get("second")}`
    }

    // Tanpa penanda zona: angka di dalam string sudah waktu Jakarta.
    const match = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{1,2}):(\d{2})(?::(\d{2}))?/.exec(s)
    if (!match) return ""
    return `${match[1]}-${match[2]}-${match[3]} ${match[4].padStart(2, "0")}:${match[5]}:${match[6] ?? "00"}`
}

/**
 * Menit sejak tengah malam (waktu Jakarta) — diturunkan dari formatJam supaya
 * tabel dan kartu rata-rata selalu menampilkan jam yang identik.
 */
function menitJakarta(value: string | null | undefined): number | null {
    const jam = formatJam(value)
    if (jam === "—") return null
    const [h, m] = jam.split(":").map(Number)
    return h * 60 + m
}

/** "30 Sep 2026" dalam WIB — menerima tanggal YYYY-MM-DD maupun timestamp */
function tanggalWIB(value: string | null | undefined): string {
    const t = toTime(value)
    if (!t) return "—"
    return new Date(t).toLocaleDateString("id-ID", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: APP_TIMEZONE,
    })
}

function OutboundTableImpl({
    outbounds,
    pendingOutbounds,
    isLoading,
    error,
    dateFrom,
    dateTo,
    onDateRangeChange,
    isFetching,
}: OutboundTableProps) {
    // Pencarian full-text berada di search header (sudah di-filter lewat prop `outbounds`),
    // internal menu cukup menyimpan filter status & urutan.
    const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
    const [sortKey, setSortKey] = useState<SortKey>("createdDesc")
    const [pageSize, setPageSize] = useState(PAGE_SIZE_OPTIONS[0])
    const [page, setPage] = useState(1)
    /** Detak 1 detik supaya kolom durasi berjalan (hh:mm:ss) ikut hidup. */
    const [now, setNow] = useState(() => Date.now())

    useEffect(() => {
        const id = window.setInterval(() => setNow(Date.now()), 1_000)
        return () => window.clearInterval(id)
    }, [])

    // 0. Metrik mengikuti rentang tanggal & pencarian (prop `outbounds`), bukan
    //    filter status — angka tidak berubah drastis saat chip status diganti.
    const metrics = useMemo(() => {
        let totalSeconds = 0
        let durationCount = 0
        for (const row of outbounds) {
            // `created_at` = order masuk, `jam_out` = scan out. Hitung per detik
            // supaya rata-rata bisa ditampilkan utuh dalam hh:mm:ss.
            const seconds = durationSecondsFromTimestamps(row.created_at, row.jam_out)
            if (seconds == null) continue
            totalSeconds += seconds
            durationCount += 1
        }

        const pendingUnits = new Set<string>()
        for (const row of pendingOutbounds) {
            const plate = String(row.no_polisi ?? "").trim().toUpperCase()
            const key = plate || String(row.freight_order ?? row.created_at ?? "").trim()
            if (key) pendingUnits.add(key)
        }

        return {
            averageScanOutSeconds: durationCount > 0 ? totalSeconds / durationCount : null,
            pendingScanOut: pendingUnits.size,
            totalDeliveries: outbounds.length,
        }
    }, [outbounds, pendingOutbounds])

    // 1. Filter status saja — pencarian nopol/FO ditangani search header; kabul
    //    entri data yang sudah terfilter (prop `outbounds` dari DashboardContent).
    const filtered = useMemo(() => {
        return outbounds.filter((row) => {
            if (statusFilter === "all") return true
            if (statusFilter === "menginap") {
                return isOutboundOvernight(row.jam_out, row.jam_in, now)
            }
            return outboundStatus(row.jam_out, row.jam_in).status === statusFilter
        })
    }, [outbounds, statusFilter, now])

    // 2. Urutkan
    const rows = useMemo(() => {
        const arr = [...filtered]
        const order = (r: any) => Number(r.freight_order) || 0
        switch (sortKey) {
            case "createdAsc":
                arr.sort((a, b) => toTime(a.created_at) - toTime(b.created_at))
                break
            case "orderAsc":
                arr.sort((a, b) => order(a) - order(b))
                break
            case "orderDesc":
                arr.sort((a, b) => order(b) - order(a))
                break
            default:
                arr.sort((a, b) => toTime(b.created_at) - toTime(a.created_at))
        }
        return arr
    }, [filtered, sortKey])

    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize))
    const currentPage = Math.min(page, totalPages)

    const pageRows = useMemo(
        () => rows.slice((currentPage - 1) * pageSize, currentPage * pageSize),
        [rows, currentPage, pageSize],
    )

    useEffect(() => {
        setPage(1)
    }, [rows.length, statusFilter, sortKey, pageSize])

    // ── EXPORT CSV ────────────────────────────────────────────────────────
    const handleExportCsv = () => {
        const header = ["Freight Order", "No. Polisi", "Jam Out (WIB)", "Jam In (WIB)", "Durasi (hh:mm)", "Durasi berjalan (hh:mm)", "Status"]
        const lines = rows.map((row) => {
            const info = outboundStatus(row.jam_out, row.jam_in)
            // Durasi diekspor dalam hh:mm agar identik dengan kolom tabel;
            // baris tanpa jam masuk tetap dikosongkan, bukan diberi "—".
            const durasi = durationSecondsFromTimestamps(row.jam_out, row.jam_in)
            const berjalan = info.status === "berjalan"
                ? elapsedSecondsSince(row.jam_out, now)
                : null
            // Escape CSV + netralkan formula injection (= + - @ tab CR) supaya
            // file aman dibuka di Excel/LibreOffice tanpa mengeksekusi formula.
            const escape = (v: string) => {
                const safe = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v
                return `"${safe.replace(/"/g, '""')}"`
            }
            return [
                escape(formatFreightOrder(row.freight_order)),
                escape(String(row.no_polisi ?? "")),
                escape(formatWaktuWIB(row.jam_out)),
                escape(formatWaktuWIB(row.jam_in)),
                durasi == null ? "" : formatClockDurationShort(durasi),
                berjalan == null ? "" : formatClockDurationShort(berjalan),
                escape(info.label),
            ].join(",")
        })
        const csv = [header.join(","), ...lines].join("\r\n")
        const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8;" })
        const url = URL.createObjectURL(blob)
        const a = document.createElement("a")
        a.href = url
        a.download = dateFrom || dateTo
            ? `armada-outbound_${dateFrom || "awal"}_${dateTo || "akhir"}.csv`
            : "armada-outbound_semua-tanggal.csv"
        a.click()
        URL.revokeObjectURL(url)
    }

    if (isLoading) {
        return <OutboundPageSkeleton />
    }

    if (error) {
        return (
            <div className="rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm">
                <p className="font-medium text-destructive">Gagal memuat data pengiriman</p>
                <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{error}</p>
            </div>
        )
    }

    return (
        <div className="space-y-4">
            {/* TILE METRIK */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <StatTile
                    label="Average Scan Out"
                    value={formatClockDuration(metrics.averageScanOutSeconds)}
                    icon={<Clock3 />}
                    title="Rata-rata waktu dari order dibuat sampai jam keluar (scan out)"
                    hint="Rata-rata order dibuat → scan out"
                    compact
                />
                <StatTile
                    label="Total Mobil Belum Scan Out"
                    value={formatNumber(metrics.pendingScanOut)}
                    icon={<Truck />}
                    title="Jumlah nopol unik tanpa jam keluar dan jam masuk pada rentang tanggal aktif"
                    hint="Unit tanpa jam keluar"
                    compact
                />
                <StatTile
                    label="Total Pengiriman"
                    value={formatNumber(metrics.totalDeliveries)}
                    icon={<Send />}
                    title="Jumlah baris pengiriman pada rentang tanggal aktif"
                    hint="Baris pengiriman pada rentang ini"
                    compact
                />
            </div>

            {/* KONTROL — kiri: rentang tanggal; kanan: reset + export + urutan + paginasi */}
            <FilterToolbar
                date={{
                    idPrefix: "outbound",
                    from: dateFrom,
                    to: dateTo,
                    onApply: onDateRangeChange,
                    isFetching,
                }}
                actions={
                    <div className="grid w-full grid-cols-2 gap-2 sm:flex sm:w-auto sm:flex-wrap sm:items-center">
                        <Button
                            variant="outline"
                            size="sm"
                            className="col-span-2 h-9 w-full gap-1.5 bg-card sm:col-span-1 sm:h-8 sm:w-auto"
                            onClick={handleExportCsv}
                            disabled={rows.length === 0}
                        >
                            <Download className="h-3.5 w-3.5" /> Export CSV
                        </Button>

                        <Select value={sortKey} onValueChange={(v) => setSortKey(v as SortKey)}>
                            <SelectTrigger className="h-9 w-full bg-card sm:h-8 sm:w-[150px]">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                <SelectItem value="createdDesc">Terbaru</SelectItem>
                                <SelectItem value="createdAsc">Terlama</SelectItem>
                                <SelectItem value="orderDesc">Order tertinggi</SelectItem>
                                <SelectItem value="orderAsc">Order terendah</SelectItem>
                            </SelectContent>
                        </Select>

                        <Select value={String(pageSize)} onValueChange={(v) => setPageSize(Number(v))}>
                            <SelectTrigger className="h-9 w-full bg-card sm:h-8 sm:w-[112px]">
                                <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                                {PAGE_SIZE_OPTIONS.map((n) => (
                                    <SelectItem key={n} value={String(n)}>
                                        {n} baris
                                    </SelectItem>
                                ))}
                            </SelectContent>
                        </Select>
                    </div>
                }
            />

            {/* Baris chip status */}
            <FilterChips
                ariaLabel="Filter status pengiriman"
                options={STATUS_FILTERS}
                value={statusFilter}
                onChange={setStatusFilter}
                className="w-full flex-wrap overflow-visible"
            />

            {/* TABEL */}
            <div className="overflow-hidden rounded-xl border bg-card shadow-sm">
                <Table className="min-w-[760px] table-fixed">
                    <TableHeader className="bg-muted/40">
                        <TableRow className="hover:bg-transparent">
                            <TableHead className="w-12 text-center">#</TableHead>
                            <TableHead className="w-[160px] text-center whitespace-nowrap">
                                <button
                                    type="button"
                                    onClick={() => setSortKey((k) => (k === "orderAsc" ? "orderDesc" : "orderAsc"))}
                                    className="inline-flex items-center gap-1.5 font-medium transition-colors hover:text-foreground"
                                >
                                    Freight Order
                                    {sortKey === "orderAsc" ? (
                                        <ChevronUp className="h-3.5 w-3.5 text-primary" />
                                    ) : sortKey === "orderDesc" ? (
                                        <ChevronDown className="h-3.5 w-3.5 text-primary" />
                                    ) : (
                                        <ArrowUpDown className="h-3.5 w-3.5 opacity-50" />
                                    )}
                                </button>
                            </TableHead>
                            {/* Lebar dipatok supaya kolom tidak bergeser saat baris
                                menginap memunculkan ikon tambahan, dan tabel tetap
                                muat tanpa scroll horizontal di desktop. */}
                            <TableHead className="w-[136px] text-center whitespace-nowrap">No. Polisi</TableHead>
                            <TableHead className="w-[96px] text-center whitespace-nowrap">Jam Out (WIB)</TableHead>
                            <TableHead className="w-[96px] text-center whitespace-nowrap">Jam In (WIB)</TableHead>
                            <TableHead className="w-[132px] text-center whitespace-nowrap">Durasi</TableHead>
                            <TableHead className="w-[104px] text-center whitespace-nowrap">Status</TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {pageRows.length > 0 ? (
                            pageRows.map((row, i) => {
                                const info = outboundStatus(row.jam_out, row.jam_in)
                                const durasi = durationMinutesFromTimestamps(row.jam_out, row.jam_in)
                                const durasiDetik = durationSecondsFromTimestamps(row.jam_out, row.jam_in)
                                const berjalanDetik = info.status === "berjalan"
                                    ? elapsedSecondsSince(row.jam_out, now)
                                    : null
                                const menginap = isOutboundOvernight(row.jam_out, row.jam_in, now)
                                const hoursOut = elapsedHoursSince(row.jam_out, now)
                                // Tanggal FO = expected departure Pre Arrival bila ada;
                                // fallback ke created_at untuk FO tanpa task Pre Arrival.
                                const tanggalFO = row.expected_departure
                                    ? tanggalWIB(`${String(row.expected_departure)}T00:00:00+07:00`)
                                    : tanggalWIB(row.created_at)
                                return (
                                    <TableRow key={rowKey(row, i)} className="transition-colors hover:bg-muted/40">
                                        <TableCell className="py-2.5 text-center font-mono text-sm tabular-nums text-muted-foreground">
                                            {(currentPage - 1) * pageSize + i + 1}
                                        </TableCell>
                                        <TableCell className="py-2.5 text-center">
                                            <div
                                                title={formatFreightOrder(row.freight_order)}
                                                className="truncate font-mono text-sm font-medium tabular-nums"
                                            >
                                                {formatFreightOrder(row.freight_order)}
                                            </div>
                                            {(row.expected_departure || row.created_at) && (
                                                <div
                                                    className="mt-0.5 truncate text-xs text-muted-foreground"
                                                    title={
                                                        row.expected_departure
                                                            ? "Tanggal expected departure (Pre Arrival)"
                                                            : undefined
                                                    }
                                                >
                                                    {tanggalFO}
                                                </div>
                                            )}
                                        </TableCell>
                                        <TableCell className="py-2.5 text-center">
                                            <div className="flex items-center justify-center gap-1.5 whitespace-nowrap">
                                                <span className="text-sm">{row.no_polisi || "—"}</span>
                                                {/* Penanda menginap menempel di nopol, bukan di
                                                    kolom Status, agar lebar status tidak berubah
                                                    antar baris. Ikon 24×24, detail di tooltip. */}
                                                {menginap && (
                                                    <Badge
                                                        variant="outline"
                                                        aria-label={
                                                            info.status === "selesai"
                                                                ? `Menginap: trip selesai dengan durasi ${Math.floor((durasi ?? 0) / 60)} jam`
                                                                : `Menginap: keluar ${Math.floor(hoursOut ?? 0)} jam tanpa jam masuk`
                                                        }
                                                        title={
                                                            info.status === "selesai"
                                                                ? `Menginap — trip selesai, durasi ${formatDuration(durasi)} (lebih dari ${OUTBOUND_LATE_HOURS} jam)`
                                                                : `Menginap — keluar ${Math.floor(hoursOut ?? 0)} jam, belum kembali`
                                                        }
                                                        className="h-6 w-6 shrink-0 justify-center gap-0 border-amber-500/35 bg-amber-500/10 px-0 text-amber-700 dark:text-amber-400"
                                                    >
                                                        <Moon className="h-3 w-3" />
                                                    </Badge>
                                                )}
                                            </div>
                                        </TableCell>
                                        <TableCell className="py-2.5 text-center font-mono text-sm tabular-nums">
                                            {formatJam(row.jam_out)}
                                        </TableCell>
                                        <TableCell className="py-2.5 text-center font-mono text-sm tabular-nums">
                                            {formatJam(row.jam_in)}
                                        </TableCell>
                                        <TableCell className="py-2.5 text-center font-mono text-sm tabular-nums">
                                            {info.status === "berjalan" ? (
                                                <span
                                                    title="Durasi sejak jam keluar"
                                                    className={cn(
                                                        "inline-flex items-center justify-center whitespace-nowrap rounded-md px-1.5 py-1 text-sm tabular-nums",
                                                        menginap
                                                            ? "bg-amber-500/10 font-medium text-amber-700 dark:text-amber-400"
                                                            : "text-muted-foreground",
                                                    )}
                                                >
                                                    {formatClockDurationShort(berjalanDetik)}
                                                </span>
                                            ) : (
                                                <span className="text-sm text-muted-foreground">
                                                    {formatClockDurationShort(durasiDetik)}
                                                </span>
                                            )}
                                        </TableCell>
                                        <TableCell className="py-2.5 text-center">
                                            <Badge variant="outline" className={cn("shrink-0 text-sm", info.className)}>
                                                {info.label}
                                            </Badge>
                                        </TableCell>
                                    </TableRow>
                                )
                            })
                        ) : (
                            <TableRow>
                                <TableCell colSpan={COLUMN_COUNT} className="h-40 text-center">
                                    <div className="mx-auto max-w-sm space-y-2">
                                        <p className="text-sm font-medium">
                                            Tidak ada data pengiriman
                                        </p>
                                        <p className="text-xs leading-relaxed text-muted-foreground">
                                            {outbounds.length === 0
                                                ? dateFrom || dateTo
                                                    ? `Tidak ada data pada rentang ${tanggalWIB(dateFrom)} – ${tanggalWIB(dateTo)}.`
                                                    : "Tidak ada data pada seluruh tanggal."
                                                : "Hapus filter status untuk melihat semua baris."}
                                        </p>
                                        {statusFilter !== "all" && (
                                            <Button
                                                variant="outline"
                                                size="sm"
                                                className="gap-1.5"
                                                onClick={() => {
                                                    setStatusFilter("all")
                                                }}
                                            >
                                                <X className="h-3.5 w-3.5" /> Bersihkan filter
                                            </Button>
                                        )}
                                    </div>
                                </TableCell>
                            </TableRow>
                        )}
                    </TableBody>
                </Table>
            </div>

            {/* PAGINASI */}
            {rows.length > 0 && (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs tabular-nums text-muted-foreground">
                        Menampilkan {(currentPage - 1) * pageSize + 1}–
                        {Math.min(currentPage * pageSize, rows.length)} dari{" "}
                        {formatNumber(rows.length)} outbound
                    </p>

                    {totalPages > 1 && (
                        <Pagination className="mx-0 w-auto">
                            <PaginationContent>
                                <PaginationItem>
                                    <PaginationPrevious
                                        disabled={currentPage <= 1}
                                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                                    />
                                </PaginationItem>
                                <PaginationItem className="flex items-center gap-2 px-2">
                                    <input
                                        type="number"
                                        aria-label="Nomor halaman"
                                        min={1}
                                        max={totalPages}
                                        value={currentPage}
                                        onChange={(e) => {
                                            const val = parseInt(e.target.value)
                                            if (!Number.isNaN(val)) setPage(Math.min(Math.max(1, val), totalPages))
                                        }}
                                        className="h-8 w-16 rounded-md border border-input bg-background text-center text-sm"
                                    />
                                    <span className="text-sm text-muted-foreground">dari {totalPages}</span>
                                </PaginationItem>
                                <PaginationItem>
                                    <PaginationNext
                                        disabled={currentPage >= totalPages}
                                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                                    />
                                </PaginationItem>
                            </PaginationContent>
                        </Pagination>
                    )}
                </div>
            )}

        </div>
    )
}

export const OutboundTable = memo(OutboundTableImpl)
