import { NextResponse } from "next/server"

import { getSupabaseAdmin } from "@/utils/supabase-admin"
import { isMissingPreArrivalTable } from "@/lib/pre-arrival/db"
import { getDriverSession } from "@/lib/pre-arrival/driver-auth"
import { todayWib } from "@/lib/pre-arrival/format"
import type { DriverTask, PreArrivalFleetEvent } from "@/lib/pre-arrival/types"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Berapa hari ke belakang sisa toko ikut ditarik (carry-over). */
const CARRY_OVER_DAYS = 7

const BASE_COLUMNS =
  "id,tanggal,freight_order,nopol,driver_name,customer_id,customer_name,latitude,longitude,phone,phone_status,no_delivery,urutan,status,wa_opened_at,proof_uploaded_at,proof_path,failure_reason"
const SKR_COLUMNS = `${BASE_COLUMNS},skr_partial,skr_note`

const FLEET_COLUMNS = "id,tanggal,freight_order,nopol,jenis,alasan,note,active,started_at,ended_at"

/** Geser tanggal YYYY-MM-DD sebanyak `days` hari. */
function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

export async function GET(request: Request) {
  const driver = await getDriverSession()
  if (!driver) {
    return NextResponse.json({ error: "Sesi driver berakhir. Silakan masuk ulang." }, { status: 401 })
  }

  const requested = new URL(request.url).searchParams.get("date")
  if (requested && !/^\d{4}-\d{2}-\d{2}$/.test(requested)) {
    return NextResponse.json({ error: "Format tanggal harus YYYY-MM-DD." }, { status: 400 })
  }
  const date = requested || todayWib()
  const carryFrom = shiftDate(date, -CARRY_OVER_DAYS)

  const admin = getSupabaseAdmin()
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY belum diset." }, { status: 500 })
  }

  function buildTaskQuery(columns: string) {
    return admin!
      .from("pre_arrival_tasks")
      .select(columns)
      .eq("driver_id", driver!.id)
      .eq("name_status", "ok")
      // Carry-over: sisa toko dari FO hari sebelumnya ikut tampil hari ini.
      .gte("tanggal", carryFrom)
      .or(`tanggal.eq.${date},and(tanggal.lt.${date},status.in.(belum,wa_dibuka,terkirim))`)
      .order("tanggal", { ascending: true })
      .order("freight_order", { ascending: true })
      .order("urutan", { ascending: true })
  }

  let result = await buildTaskQuery(SKR_COLUMNS)
  let skrColumnsReady = true

  // Kolom SKR belum dimigrasikan: jangan gagalkan seluruh layar driver.
  if (result.error && result.error.code === "42703") {
    skrColumnsReady = false
    result = await buildTaskQuery(BASE_COLUMNS)
  }

  if (result.error) {
    const missing = isMissingPreArrivalTable(result.error)
    return NextResponse.json(
      {
        error: missing
          ? "Tabel Pre Arrival belum ada. Jalankan supabase/sql/pre_arrival.sql."
          : "Gagal memuat tugas driver.",
      },
      { status: missing ? 503 : 500 },
    )
  }

  const rows = (result.data ?? []) as unknown as Record<string, unknown>[]
  const tasks: DriverTask[] = rows.map((row) => {
    const { proof_path, ...rest } = row
    return {
      ...rest,
      skr_partial: Boolean(row.skr_partial),
      skr_note: (row.skr_note as string | null) ?? null,
      has_proof: Boolean(proof_path),
    } as DriverTask
  })

  const { data: fleetRows, error: fleetError } = await admin
    .from("pre_arrival_fleet_events")
    .select(FLEET_COLUMNS)
    .eq("nopol", driver.nopol)
    .eq("active", true)
    .gte("tanggal", carryFrom)
    .order("started_at", { ascending: false })

  return NextResponse.json(
    {
      ok: true,
      driver,
      date,
      tasks,
      // Tabel status armada belum dimigrasikan → UI menyembunyikan tombolnya.
      fleet: (fleetError ? [] : (fleetRows ?? [])) as PreArrivalFleetEvent[],
      fleetReady: !fleetError,
      skrReady: skrColumnsReady,
    },
    { headers: { "Cache-Control": "no-store" } },
  )
}
