import { NextResponse } from "next/server"

import {
  isMissingPreArrivalTable,
  requirePreArrivalAdmin,
} from "@/lib/pre-arrival/admin-auth"
import { todayWib } from "@/lib/pre-arrival/format"
import type { PreArrivalFleetEvent, PreArrivalTaskRow } from "@/lib/pre-arrival/types"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const auth = await requirePreArrivalAdmin(request)
  if (!auth.ok) return auth.response

  const requested = new URL(request.url).searchParams.get("date")
  if (requested && !/^\d{4}-\d{2}-\d{2}$/.test(requested)) {
    return NextResponse.json({ error: "Format tanggal harus YYYY-MM-DD." }, { status: 400 })
  }
  const date = requested || todayWib()

  const { data, error } = await auth.admin
    .from("pre_arrival_tasks")
    .select("*")
    .eq("tanggal", date)
    .order("nopol", { ascending: true })
    .order("urutan", { ascending: true })

  if (error) {
    return NextResponse.json(
      {
        error: isMissingPreArrivalTable(error)
          ? "Tabel Pre Arrival belum ada. Jalankan supabase/sql/pre_arrival.sql."
          : "Gagal memuat task Pre Arrival.",
      },
      { status: isMissingPreArrivalTable(error) ? 503 : 500 },
    )
  }

  // Status armada (kendala/menginap) satu level di atas toko. Kalau tabelnya
  // belum ada, monitor tetap jalan tanpa badge armada.
  const fleetResult = await auth.admin
    .from("pre_arrival_fleet_events")
    .select("id,tanggal,freight_order,nopol,jenis,alasan,note,active,started_at,ended_at")
    .eq("tanggal", date)
    .eq("active", true)
    .order("started_at", { ascending: true })

  const tasks = (data ?? []) as PreArrivalTaskRow[]
  const fleet = fleetResult.error ? [] : ((fleetResult.data ?? []) as PreArrivalFleetEvent[])
  // Satu pass: daftar per tanggal kecil (puluhan), tapi hindari 7x filter.
  const summary = {
    total: tasks.length,
    belum: 0,
    wa_dibuka: 0,
    terkirim: 0,
    selesai: 0,
    gagal: 0,
    perlu_verifikasi: 0,
  }
  for (const task of tasks) {
    if (task.status === "belum") summary.belum++
    else if (task.status === "wa_dibuka") summary.wa_dibuka++
    else if (task.status === "terkirim") summary.terkirim++
    else if (task.status === "selesai") summary.selesai++
    else if (task.status === "gagal") summary.gagal++
    if (task.name_status === "beda") summary.perlu_verifikasi++
  }

  return NextResponse.json(
    { ok: true, date, tasks, summary, fleet, fleetReady: !fleetResult.error },
    { headers: { "Cache-Control": "no-store" } },
  )
}
