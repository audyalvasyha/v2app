import { NextResponse } from "next/server"

import { getSupabaseAdmin } from "@/utils/supabase-admin"
import { isMissingPreArrivalTable } from "@/lib/pre-arrival/db"
import { getDriverSession } from "@/lib/pre-arrival/driver-auth"
import { todayWib } from "@/lib/pre-arrival/format"
import type { DriverTask } from "@/lib/pre-arrival/types"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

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

  const admin = getSupabaseAdmin()
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY belum diset." }, { status: 500 })
  }

  const { data, error } = await admin
    .from("pre_arrival_tasks")
    .select(
      "id,tanggal,freight_order,nopol,driver_name,customer_id,customer_name,latitude,longitude,phone,phone_status,no_delivery,urutan,status,wa_opened_at,proof_uploaded_at,proof_path,failure_reason",
    )
    .eq("driver_id", driver.id)
    .eq("tanggal", date)
    .eq("name_status", "ok")
    // Task yang dibatalkan admin TETAP dikirim supaya driver tidak berangkat.
    .order("freight_order", { ascending: true })
    .order("urutan", { ascending: true })

  if (error) {
    const missing = isMissingPreArrivalTable(error)
    return NextResponse.json(
      {
        error: missing
          ? "Tabel Pre Arrival belum ada. Jalankan supabase/sql/pre_arrival.sql."
          : "Gagal memuat tugas driver.",
      },
      { status: missing ? 503 : 500 },
    )
  }

  const tasks: DriverTask[] = (data ?? []).map((row) => {
    const { proof_path, ...rest } = row
    return { ...rest, has_proof: Boolean(proof_path) } as DriverTask
  })

  return NextResponse.json(
    { ok: true, driver, date, tasks },
    { headers: { "Cache-Control": "no-store" } },
  )
}
