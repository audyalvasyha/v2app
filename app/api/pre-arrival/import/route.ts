import { NextResponse } from "next/server"

import { hashPin } from "@/lib/pre-arrival/driver-auth"
import {
  isMissingPreArrivalTable,
  requirePreArrivalAdmin,
} from "@/lib/pre-arrival/admin-auth"
import {
  normalizeCustomerName,
  normalizePlate,
  normalizeWhatsAppPhone,
} from "@/lib/pre-arrival/format"
import type {
  ImportPreviewResponse,
  ImportPreviewRow,
  ImportResultResponse,
  ImportSummary,
  PreArrivalCsvTask,
} from "@/lib/pre-arrival/types"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const MAX_TASKS = 5000
const CHUNK_SIZE = 100

function chunk<T>(values: T[], size: number): T[][] {
  const result: T[][] = []
  for (let i = 0; i < values.length; i += size) result.push(values.slice(i, i + size))
  return result
}

function maskPhone(phone: string | null): string | null {
  if (!phone) return null
  if (phone.length <= 6) return "****"
  return `${phone.slice(0, 4)}****${phone.slice(-3)}`
}

function cleanTask(raw: unknown): PreArrivalCsvTask | null {
  if (!raw || typeof raw !== "object") return null
  const value = raw as Record<string, unknown>
  const tanggal = String(value.tanggal ?? "").trim()
  const nopol = normalizePlate(String(value.nopol ?? "").slice(0, 64))
  const freightOrder = String(value.freight_order ?? "").trim().slice(0, 64)
  const customerId = String(value.customer_id ?? "").trim().slice(0, 64)
  const customerName = String(value.customer_name ?? "").trim().slice(0, 200)

  if (!/^\d{4}-\d{2}-\d{2}$/.test(tanggal)) return null
  if (!nopol || nopol.length > 20 || !freightOrder || !customerId || !customerName) return null

  const delivery = Array.isArray(value.no_delivery)
    ? [
        ...new Set(
          value.no_delivery
            .slice(0, 100)
            .map((item) => String(item).trim().slice(0, 64))
            .filter(Boolean),
        ),
      ]
    : []
  const urutanRaw = Number(value.urutan)

  return {
    tanggal,
    freight_order: freightOrder,
    nopol,
    nama_delman: String(value.nama_delman ?? "").trim().slice(0, 100),
    customer_id: customerId,
    customer_name: customerName,
    no_delivery: delivery,
    urutan:
      Number.isFinite(urutanRaw) && urutanRaw > 0
        ? Math.min(Math.trunc(urutanRaw), 1_000_000)
        : 0,
  }
}

/** Dedupe & gabung DO kalau client mengirim baris ganda. */
function mergeTasks(tasks: PreArrivalCsvTask[]): PreArrivalCsvTask[] {
  const map = new Map<string, PreArrivalCsvTask>()
  for (const task of tasks) {
    const key = `${task.tanggal}|${task.freight_order}|${task.nopol}|${task.customer_id}`
    const existing = map.get(key)
    if (existing) {
      for (const delivery of task.no_delivery) {
        if (!existing.no_delivery.includes(delivery)) existing.no_delivery.push(delivery)
      }
      existing.urutan = Math.min(existing.urutan, task.urutan)
      if (!existing.nama_delman && task.nama_delman) existing.nama_delman = task.nama_delman
    } else {
      map.set(key, { ...task, no_delivery: [...task.no_delivery] })
    }
  }
  return [...map.values()]
}

export async function POST(request: Request) {
  const auth = await requirePreArrivalAdmin(request)
  if (!auth.ok) return auth.response

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: "Body harus JSON." }, { status: 400 })
  }

  const dryRun = body.dryRun === true
  const rawTasks = Array.isArray(body.tasks) ? body.tasks : []
  if (rawTasks.length === 0) {
    return NextResponse.json({ error: "Tidak ada baris untuk diimport." }, { status: 400 })
  }
  if (rawTasks.length > MAX_TASKS) {
    return NextResponse.json(
      { error: `Maksimal ${MAX_TASKS} baris per import.` },
      { status: 400 },
    )
  }

  const cleaned = rawTasks.map(cleanTask)
  const invalidInput = cleaned.filter((task) => task === null).length
  const tasks = mergeTasks(cleaned.filter((task): task is PreArrivalCsvTask => Boolean(task)))
  if (tasks.length === 0) {
    return NextResponse.json({ error: "Tidak ada baris valid." }, { status: 400 })
  }

  const { admin } = auth
  const customerIds = [...new Set(tasks.map((task) => task.customer_id))]
  const customerById = new Map<
    string,
    {
      customer_id: string
      customer_name: string | null
      telephone_number: string | null
      latitude: number | null
      longitude: number | null
    }
  >()

  for (const ids of chunk(customerIds, CHUNK_SIZE)) {
    const { data, error } = await admin
      .from("customers_new")
      .select("customer_id,customer_name,telephone_number,latitude,longitude")
      .in("customer_id", ids)
    if (error) {
      return NextResponse.json(
        { error: "Gagal membaca master customer." },
        { status: 500 },
      )
    }
    for (const row of data ?? []) customerById.set(row.customer_id, row)
  }

  const nopols = [...new Set(tasks.map((task) => task.nopol))]
  const driverByNopol = new Map<
    string,
    { id: string; nama: string; nopol: string; active: boolean }
  >()

  for (const values of chunk(nopols, CHUNK_SIZE)) {
    const { data, error } = await admin
      .from("driver_profiles")
      .select("id,nama,nopol,active")
      .in("nopol", values)
    if (error) {
      if (isMissingPreArrivalTable(error)) {
        return NextResponse.json(
          { error: "Tabel Pre Arrival belum ada. Jalankan supabase/sql/pre_arrival.sql." },
          { status: 503 },
        )
      }
      return NextResponse.json({ error: "Gagal membaca data driver." }, { status: 500 })
    }
    for (const row of data ?? []) driverByNopol.set(row.nopol, row)
  }

  const summary: ImportSummary = {
    total: tasks.length + invalidInput,
    valid: 0,
    needs_review: 0,
    invalid_phone: 0,
    missing_customers: 0,
    new_drivers: [],
    errors: [],
  }
  if (invalidInput > 0) {
    summary.errors.push({ row: "-", message: `${invalidInput} baris tidak valid dan dilewati.` })
  }

  const newDriverSet = new Set<string>()
  const prepared: Array<{
    task: PreArrivalCsvTask
    masterName: string
    nameStatus: "ok" | "beda"
    phone: string | null
    phoneStatus: "ok" | "invalid"
    latitude: number | null
    longitude: number | null
    driver: { id: string; nama: string } | null
  }> = []
  const previewRows: ImportPreviewRow[] = []

  for (const task of tasks) {
    const key = `${task.tanggal}|${task.freight_order}|${task.nopol}|${task.customer_id}`
    const master = customerById.get(task.customer_id)
    const driver = driverByNopol.get(task.nopol) ?? null

    if (!master) {
      summary.missing_customers++
      summary.errors.push({
        row: `${task.nopol} · ${task.customer_id}`,
        message: `Customer “${task.customer_name}” tidak ditemukan di customers_new.`,
      })
      previewRows.push({
        key,
        tanggal: task.tanggal,
        nopol: task.nopol,
        freight_order: task.freight_order,
        customer_id: task.customer_id,
        customer_name: task.customer_name,
        customer_name_master: null,
        name_status: null,
        phone_masked: null,
        phone_status: null,
        driver_exists: Boolean(driver),
        error: "Customer tidak ditemukan di customers_new.",
      })
      continue
    }

    const masterName = String(master.customer_name ?? "").trim()
    const nameStatus =
      masterName && normalizeCustomerName(masterName) === normalizeCustomerName(task.customer_name)
        ? "ok"
        : "beda"
    const phoneResult = normalizeWhatsAppPhone(master.telephone_number)
    const phoneStatus = phoneResult.valid ? "ok" : "invalid"

    if (!driver) newDriverSet.add(task.nopol)
    if (nameStatus === "beda") summary.needs_review++
    if (phoneStatus === "invalid") summary.invalid_phone++
    summary.valid++

    prepared.push({
      task,
      masterName: masterName || task.customer_name,
      nameStatus,
      phone: phoneResult.phone,
      phoneStatus,
      latitude: master.latitude,
      longitude: master.longitude,
      driver,
    })

    previewRows.push({
      key,
      tanggal: task.tanggal,
      nopol: task.nopol,
      freight_order: task.freight_order,
      customer_id: task.customer_id,
      customer_name: task.customer_name,
      customer_name_master: masterName || null,
      name_status: nameStatus,
      phone_masked: maskPhone(phoneResult.phone),
      phone_status: phoneStatus,
      driver_exists: Boolean(driver),
      error: null,
    })
  }

  summary.new_drivers = [...newDriverSet].sort()

  if (dryRun) {
    const response: ImportPreviewResponse = {
      ok: true,
      dryRun: true,
      summary,
      rows: previewRows,
    }
    return NextResponse.json(response)
  }

  let driversCreated = 0

  try {
    if (newDriverSet.size > 0) {
      // Salt unik per driver: hash yang sama untuk semua baris berarti
      // satu salt dipakai ulang — bocor satu, bocor semua pola rainbow.
      const pinHashByNopol = new Map<string, string>()
      for (const nopol of newDriverSet) pinHashByNopol.set(nopol, hashPin("123"))
      const nameByNopol = new Map<string, string>()
      for (const item of prepared) {
        if (!item.driver && item.task.nama_delman && !nameByNopol.has(item.task.nopol)) {
          nameByNopol.set(item.task.nopol, item.task.nama_delman)
        }
      }

      const rows = [...newDriverSet].map((nopol) => ({
        nama: (nameByNopol.get(nopol) || `Driver ${nopol}`).slice(0, 100),
        nopol,
        pin_hash: pinHashByNopol.get(nopol) ?? hashPin("123"),
        active: true,
      }))

      const { error: driverError } = await admin
        .from("driver_profiles")
        .upsert(rows, { onConflict: "nopol", ignoreDuplicates: true })

      if (driverError) {
        return NextResponse.json(
          {
            error: isMissingPreArrivalTable(driverError)
              ? "Tabel driver belum ada. Jalankan supabase/sql/pre_arrival.sql."
              : `Gagal membuat driver: ${driverError.message}`,
          },
          { status: isMissingPreArrivalTable(driverError) ? 503 : 500 },
        )
      }
      driversCreated = rows.length

      // Ambil ulang id driver yang baru dibuat (atau sudah ada karena race).
      for (const values of chunk([...newDriverSet], CHUNK_SIZE)) {
        const { data, error } = await admin
          .from("driver_profiles")
          .select("id,nama,nopol,active")
          .in("nopol", values)
        if (error) throw new Error(error.message)
        for (const row of data ?? []) driverByNopol.set(row.nopol, row)
      }
    }

    const payload = prepared.map((item) => {
      const driver = driverByNopol.get(item.task.nopol) ?? item.driver
      return {
        tanggal: item.task.tanggal,
        freight_order: item.task.freight_order,
        nopol: item.task.nopol,
        driver_id: driver?.id ?? null,
        driver_name: item.task.nama_delman || driver?.nama || null,
        customer_id: item.task.customer_id,
        customer_name: item.task.customer_name,
        customer_name_master: item.masterName,
        name_status: item.nameStatus,
        latitude: item.latitude,
        longitude: item.longitude,
        phone: item.phone,
        phone_status: item.phoneStatus,
        no_delivery: item.task.no_delivery,
        urutan: item.task.urutan,
      }
    })

    const { data: rpcData, error: rpcError } = await admin.rpc("import_pre_arrival_tasks", {
      p_rows: payload,
    })

    if (rpcError) {
      return NextResponse.json(
        {
          error: isMissingPreArrivalTable(rpcError)
            ? "Fungsi/tabel Pre Arrival belum ada. Jalankan supabase/sql/pre_arrival.sql."
            : `Gagal menyimpan task: ${rpcError.message}`,
        },
        { status: isMissingPreArrivalTable(rpcError) ? 503 : 500 },
      )
    }

    const result = (rpcData ?? {}) as { upserted?: number; skipped?: number }
    const response: ImportResultResponse = {
      ok: true,
      dryRun: false,
      summary,
      upserted: Number(result.upserted ?? 0),
      skipped: Number(result.skipped ?? 0),
      drivers_created: driversCreated,
    }
    return NextResponse.json(response)
  } catch (error) {
    console.error("[pre-arrival/import] gagal:", error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Gagal import." },
      { status: 500 },
    )
  }
}
