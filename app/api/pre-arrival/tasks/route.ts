import { NextResponse } from "next/server"

import {
  isMissingPreArrivalTable,
  requirePreArrivalAdmin,
} from "@/lib/pre-arrival/admin-auth"
import { todayWib } from "@/lib/pre-arrival/format"
import type { PreArrivalTaskRow } from "@/lib/pre-arrival/types"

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

  const tasks = (data ?? []) as PreArrivalTaskRow[]
  const summary = {
    total: tasks.length,
    belum: tasks.filter((task) => task.status === "belum").length,
    wa_dibuka: tasks.filter((task) => task.status === "wa_dibuka").length,
    terkirim: tasks.filter((task) => task.status === "terkirim").length,
    selesai: tasks.filter((task) => task.status === "selesai").length,
    gagal: tasks.filter((task) => task.status === "gagal").length,
    perlu_verifikasi: tasks.filter((task) => task.name_status === "beda").length,
  }

  return NextResponse.json(
    { ok: true, date, tasks, summary },
    { headers: { "Cache-Control": "no-store" } },
  )
}
