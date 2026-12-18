import { NextResponse } from "next/server"

import { requireUserClient } from "@/lib/ai/user-client"
import { isMissingPreArrivalTable } from "@/lib/pre-arrival/db"
import { getSupabaseAdmin } from "@/utils/supabase-admin"

/**
 * Data menu Pengiriman untuk rentang tanggal aktif.
 *
 * Tanggal FO mengikuti `pre_arrival_tasks.tanggal` (tanggal expected
 * departure Pre Arrival) untuk baris dengan freight_order + nopol yang sama.
 * Bila FO belum punya task Pre Arrival, aturan lama tetap dipakai: jam_out
 * untuk rentang tanggal, dan created_at untuk baris yang belum scan out.
 *
 * `pre_arrival_tasks` tidak bisa dibaca browser (hak SELECT dicabut), jadi
 * join dikerjakan di sini dengan service role setelah sesi user divalidasi.
 */
export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const OUTBOUND_COLS = "freight_order,no_polisi,jam_out,jam_in,created_at"
const TASK_COLS = "freight_order,nopol,tanggal"
const ROW_PAGE_SIZE = 1000
const MAX_TASK_ROWS = 50_000
const MAX_OUTBOUND_ROWS = 20_000
const ALL_OUTBOUND_LIMIT = 10_000
const PENDING_LIMIT = 1000
const IN_CHUNK_SIZE = 80

type QueryError = { code?: string | null; message?: string | null } | null

type OutboundRow = {
    freight_order: string | number | null
    no_polisi: string | null
    jam_out: string | null
    jam_in: string | null
    created_at: string | null
}

type OutboundRowWithDate = OutboundRow & { expected_departure: string | null }

type TaskRow = {
    freight_order: string | null
    nopol: string | null
    tanggal: string | null
}

function foKey(value: unknown): string {
    return String(value ?? "").trim()
}

function plateKey(value: unknown): string {
    return String(value ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "")
}

/** Kunci pencocokan FO + nopol (nopol dinormalkan seperti di Pre Arrival). */
function matchKey(row: { freight_order?: unknown; no_polisi?: unknown; nopol?: unknown }): string {
    const plate = row.no_polisi !== undefined ? row.no_polisi : row.nopol
    return `${foKey(row.freight_order)}|${plateKey(plate)}`
}

function rowIdentity(row: OutboundRow): string {
    return `${matchKey(row)}|${row.jam_out ?? ""}|${row.jam_in ?? ""}|${row.created_at ?? ""}`
}

function hasJam(value: string | null | undefined): boolean {
    return typeof value === "string" && value.trim().length > 0
}

function chunk<T>(values: T[], size: number): T[][] {
    const parts: T[][] = []
    for (let i = 0; i < values.length; i += size) parts.push(values.slice(i, i + size))
    return parts
}

function foQueryValues(fos: string[]): (string | number)[] {
    return fos.map((fo) => (/^-?\d+$/.test(fo) ? Number(fo) : fo))
}

/** Ambil semua baris lewat beberapa halaman (aman terhadap batas 1000 baris). */
async function fetchPaged<T>(
    build: () => any,
    maxRows: number,
): Promise<{ rows: T[]; error: QueryError }> {
    const rows: T[] = []
    for (let offset = 0; offset < maxRows; offset += ROW_PAGE_SIZE) {
        const { data, error } = await build().range(offset, offset + ROW_PAGE_SIZE - 1)
        if (error) return { rows, error: error as QueryError }
        const page = (data ?? []) as T[]
        rows.push(...page)
        if (page.length < ROW_PAGE_SIZE) return { rows, error: null }
    }
    return { rows, error: null }
}

function putTaskDate(map: Map<string, string>, row: TaskRow): void {
    const fo = foKey(row.freight_order)
    const plate = plateKey(row.nopol)
    const tanggal = String(row.tanggal ?? "").trim()
    if (!fo || !plate || !tanggal) return
    const key = `${fo}|${plate}`
    const prev = map.get(key)
    // FO yang sama bisa punya beberapa tanggal task; ambil yang paling baru.
    if (!prev || tanggal > prev) map.set(key, tanggal)
}

export async function GET(request: Request) {
    const auth = await requireUserClient(request)
    if (!auth.ok) return auth.response

    const admin = getSupabaseAdmin()
    if (!admin) {
        return NextResponse.json(
            { error: "SUPABASE_SERVICE_ROLE_KEY belum diset di environment server." },
            { status: 500 },
        )
    }

    const url = new URL(request.url)
    const rawFrom = (url.searchParams.get("from") ?? "").trim()
    const rawTo = (url.searchParams.get("to") ?? "").trim()
    const datePattern = /^\d{4}-\d{2}-\d{2}$/
    if ((rawFrom && !datePattern.test(rawFrom)) || (rawTo && !datePattern.test(rawTo))) {
        return NextResponse.json(
            { error: "Rentang tanggal tidak valid. Pilih tanggal dari dan sampai." },
            { status: 400 },
        )
    }
    // Rentang terbalik dibalik otomatis, sama seperti perilaku lama di klien.
    const [start, end] = rawFrom && rawTo && rawFrom > rawTo ? [rawTo, rawFrom] : [rawFrom, rawTo]
    const hasFrom = start !== ""
    const hasTo = end !== ""
    const noRange = !hasFrom && !hasTo

    let toExclusive: string | null = null
    if (hasTo) {
        const next = new Date(`${end}T00:00:00+07:00`)
        next.setDate(next.getDate() + 1)
        toExclusive = next.toISOString()
    }
    const fromTs = hasFrom ? `${start}T00:00:00+07:00` : null

    // 1) Task Pre Arrival pada rentang tanggal → tanggal expected departure.
    const taskInRange = new Map<string, string>()
    const foInRange = new Set<string>()
    if (!noRange) {
        const { rows, error } = await fetchPaged<TaskRow>(
            () => {
                let q = admin
                    .from("pre_arrival_tasks")
                    .select(TASK_COLS)
                    .order("tanggal", { ascending: true })
                    .order("id", { ascending: true })
                if (hasFrom) q = q.gte("tanggal", start)
                if (hasTo) q = q.lte("tanggal", end)
                return q
            },
            MAX_TASK_ROWS,
        )
        if (error) {
            if (!isMissingPreArrivalTable(error)) {
                return NextResponse.json(
                    { error: error.message || "Gagal membaca tanggal Pre Arrival." },
                    { status: 500 },
                )
            }
        } else {
            for (const row of rows) {
                putTaskDate(taskInRange, row)
                const fo = foKey(row.freight_order)
                if (fo) foInRange.add(fo)
            }
        }
    }

    // 2) Kandidat baris armada_outbound:
    //    - main: rentang jam_out (atau semua baris bila tanpa rentang)
    //    - pending: jam_out & jam_in kosong (rentang created_at)
    //    - foRows: semua baris milik FO yang punya task pada rentang tanggal
    const mainResult = await fetchPaged<OutboundRow>(
        () => {
            let q = admin.from("armada_outbound").select(OUTBOUND_COLS)
            if (fromTs) q = q.gte("jam_out", fromTs)
            if (toExclusive) q = q.lt("jam_out", toExclusive)
            return q
                .order("jam_out", { ascending: false, nullsFirst: false })
                .order("created_at", { ascending: false })
                .order("freight_order", { ascending: false })
                .order("no_polisi", { ascending: true })
        },
        noRange ? ALL_OUTBOUND_LIMIT : MAX_OUTBOUND_ROWS,
    )
    if (mainResult.error) {
        return NextResponse.json(
            { error: mainResult.error.message || "Gagal memuat data pengiriman." },
            { status: 500 },
        )
    }

    let pendingQuery = admin
        .from("armada_outbound")
        .select(OUTBOUND_COLS)
        .is("jam_out", null)
        .is("jam_in", null)
    if (fromTs) pendingQuery = pendingQuery.gte("created_at", fromTs)
    if (toExclusive) pendingQuery = pendingQuery.lt("created_at", toExclusive)
    const pendingResult = await pendingQuery
        .order("created_at", { ascending: false })
        .limit(PENDING_LIMIT)
    if (pendingResult.error) {
        return NextResponse.json(
            { error: pendingResult.error.message || "Gagal memuat data pengiriman." },
            { status: 500 },
        )
    }

    const foRows: OutboundRow[] = []
    if (!noRange && foInRange.size > 0) {
        for (const part of chunk(foQueryValues([...foInRange]), IN_CHUNK_SIZE)) {
            const { rows, error } = await fetchPaged<OutboundRow>(
                () =>
                    admin
                        .from("armada_outbound")
                        .select(OUTBOUND_COLS)
                        .in("freight_order", part)
                        .order("freight_order", { ascending: true })
                        .order("no_polisi", { ascending: true })
                        .order("created_at", { ascending: true }),
                MAX_OUTBOUND_ROWS,
            )
            if (error) {
                return NextResponse.json(
                    { error: error.message || "Gagal memuat data pengiriman." },
                    { status: 500 },
                )
            }
            foRows.push(...rows)
        }
    }

    const mainRows = mainResult.rows as OutboundRow[]
    const pendingRows = (pendingResult.data ?? []) as OutboundRow[]

    // 3) Tanggal expected departure untuk kandidat yang tidak cocok dengan task
    //    di rentang tanggal — dipakai untuk menampilkan tanggal FO dan untuk
    //    menyingkirkan FO yang task-nya jatuh di luar rentang.
    const lookupFos = new Set<string>()
    const collectLookup = (row: OutboundRow) => {
        const key = matchKey(row)
        if (taskInRange.has(key)) return
        const fo = foKey(row.freight_order)
        if (fo) lookupFos.add(fo)
    }
    mainRows.forEach(collectLookup)
    pendingRows.forEach(collectLookup)
    foRows.forEach(collectLookup)

    const taskAnyDate = new Map<string, string>()
    if (lookupFos.size > 0) {
        for (const part of chunk([...lookupFos], IN_CHUNK_SIZE)) {
            const { rows, error } = await fetchPaged<TaskRow>(
                () =>
                    admin
                        .from("pre_arrival_tasks")
                        .select(TASK_COLS)
                        .in("freight_order", part)
                        .order("id", { ascending: true }),
                MAX_TASK_ROWS,
            )
            if (error) {
                if (isMissingPreArrivalTable(error)) break
                return NextResponse.json(
                    { error: error.message || "Gagal membaca tanggal Pre Arrival." },
                    { status: 500 },
                )
            }
            for (const row of rows) putTaskDate(taskAnyDate, row)
        }
    }

    const expectedFor = (key: string): string | null =>
        taskInRange.get(key) ?? taskAnyDate.get(key) ?? null

    const outbounds = new Map<string, OutboundRowWithDate>()
    const pending = new Map<string, OutboundRowWithDate>()
    const addOutbound = (row: OutboundRow, expected: string | null) => {
        const id = rowIdentity(row)
        if (!outbounds.has(id)) outbounds.set(id, { ...row, expected_departure: expected })
    }
    const addPending = (row: OutboundRow, expected: string | null) => {
        const id = rowIdentity(row)
        if (!pending.has(id)) pending.set(id, { ...row, expected_departure: expected })
    }

    if (noRange) {
        for (const row of mainRows) addOutbound(row, expectedFor(matchKey(row)))
        for (const row of pendingRows) addPending(row, expectedFor(matchKey(row)))
    } else {
        // Baris dengan FO yang punya task: tanggal task yang menentukan.
        for (const row of mainRows) {
            const key = matchKey(row)
            if (taskInRange.has(key) || taskAnyDate.has(key)) {
                const tanggal = taskInRange.get(key)
                if (tanggal) addOutbound(row, tanggal)
                continue
            }
            // Tanpa task Pre Arrival: aturan lama (jam_out dalam rentang).
            addOutbound(row, null)
        }

        // Semua baris milik FO dengan task pada rentang: masuk walau jam_out
        // atau created_at-nya di luar rentang tanggal.
        for (const row of foRows) {
            const key = matchKey(row)
            const tanggal = taskInRange.get(key)
            if (!tanggal) continue
            if (hasJam(row.jam_out)) addOutbound(row, tanggal)
            else if (!hasJam(row.jam_in)) addPending(row, tanggal)
        }

        for (const row of pendingRows) {
            const key = matchKey(row)
            if (taskInRange.has(key) || taskAnyDate.has(key)) {
                const tanggal = taskInRange.get(key)
                if (tanggal) addPending(row, tanggal)
                continue
            }
            // Tanpa task Pre Arrival: aturan lama (created_at dalam rentang).
            addPending(row, null)
        }
    }

    return NextResponse.json(
        {
            outbounds: [...outbounds.values()],
            pendingOutbounds: [...pending.values()],
        },
        { headers: { "Cache-Control": "no-store" } },
    )
}
