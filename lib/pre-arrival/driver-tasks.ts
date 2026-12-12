import type { SupabaseClient } from "@supabase/supabase-js"

import { isMissingPreArrivalTable } from "./db"
import { readAppSetting } from "./settings"
import type { DriverTask, PreArrivalFleetEvent } from "./types"

/**
 * Satu sumber data untuk layar driver.
 *
 * Dipakai dua tempat: `/api/driver/tasks` (fetch ulang setelah aksi) dan
 * `app/driver/page.tsx` (render pertama di server). Sebelumnya dua salinan
 * query harus dirawat bersamaan.
 *
 * Query task dan query status armada tidak saling butuh, jadi dijalankan
 * bersamaan. Dua round-trip DB yang tadinya berurutan sekarang jadi satu.
 */

/** Berapa hari ke belakang sisa toko ikut ditarik (carry-over). */
export const CARRY_OVER_DAYS = 7

const BASE_COLUMNS =
  "id,tanggal,freight_order,nopol,driver_name,customer_id,customer_name,latitude,longitude,phone,phone_status,no_delivery,urutan,status,wa_opened_at,proof_uploaded_at,proof_path,failure_reason"
const SKR_COLUMNS = `${BASE_COLUMNS},skr_partial,skr_note`

const FLEET_COLUMNS = "id,tanggal,freight_order,nopol,jenis,alasan,note,active,started_at,ended_at"

export interface DriverTasksSnapshot {
  date: string
  tasks: DriverTask[]
  fleet: PreArrivalFleetEvent[]
  fleetReady: boolean
  skrReady: boolean
}

export type DriverTasksResult =
  | { ok: true; data: DriverTasksSnapshot }
  | { ok: false; missing: boolean; message: string }

/** Geser tanggal YYYY-MM-DD sebanyak `days` hari. */
function shiftDate(date: string, days: number): string {
  const value = new Date(`${date}T00:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

export async function loadDriverTasks(
  admin: SupabaseClient,
  driver: { id: string; nopol: string },
  date: string,
): Promise<DriverTasksResult> {
  const carryFrom = shiftDate(date, -CARRY_OVER_DAYS)

  // Default mati: admin menyalakan carry-over dari dashboard. Selama masa
  // percobaan sisa FO hari sebelumnya bisa ratusan dan membuat total toko
  // hari ini terlihat membengkak.
  const carryOver = await readAppSetting(admin, "driver_carry_over")

  function buildTaskQuery(columns: string) {
    const scoped = admin
      .from("pre_arrival_tasks")
      .select(columns)
      .eq("driver_id", driver.id)
      .eq("name_status", "ok")

    // Carry-over: sisa toko dari FO hari sebelumnya ikut tampil hari ini.
    const filtered = carryOver
      ? scoped
          .gte("tanggal", carryFrom)
          .or(`tanggal.eq.${date},and(tanggal.lt.${date},status.in.(belum,wa_dibuka,terkirim))`)
      : scoped.eq("tanggal", date)

    return filtered
      .order("tanggal", { ascending: true })
      .order("freight_order", { ascending: true })
      .order("urutan", { ascending: true })
  }

  // Kolom SKR belum dimigrasikan: jangan gagalkan seluruh layar driver.
  const taskRun = (async () => {
    let result = await buildTaskQuery(SKR_COLUMNS)
    let skrReady = true
    if (result.error && result.error.code === "42703") {
      skrReady = false
      result = await buildTaskQuery(BASE_COLUMNS)
    }
    return { result, skrReady }
  })()

  // Tabel status armada belum dimigrasikan → UI menyembunyikan tombolnya.
  const fleetRun = admin
    .from("pre_arrival_fleet_events")
    .select(FLEET_COLUMNS)
    .eq("nopol", driver.nopol)
    .eq("active", true)
    .gte("tanggal", carryFrom)
    .order("started_at", { ascending: false })

  const [{ result, skrReady }, fleetResult] = await Promise.all([taskRun, fleetRun])

  if (result.error) {
    const missing = isMissingPreArrivalTable(result.error)
    return {
      ok: false,
      missing,
      message: missing
        ? "Tabel Pre Arrival belum ada. Jalankan supabase/sql/pre_arrival.sql."
        : "Gagal memuat tugas driver.",
    }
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

  return {
    ok: true,
    data: {
      date,
      tasks,
      fleet: (fleetResult.error ? [] : (fleetResult.data ?? [])) as PreArrivalFleetEvent[],
      fleetReady: !fleetResult.error,
      skrReady,
    },
  }
}
