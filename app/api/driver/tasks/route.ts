import { NextResponse } from "next/server"

import { getSupabaseAdmin } from "@/utils/supabase-admin"
import { getDriverSession } from "@/lib/pre-arrival/driver-auth"
import { loadDriverTasks } from "@/lib/pre-arrival/driver-tasks"
import { todayWib } from "@/lib/pre-arrival/format"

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

  const loaded = await loadDriverTasks(admin, driver, date)
  if (!loaded.ok) {
    return NextResponse.json(
      { error: loaded.message },
      { status: loaded.missing ? 503 : 500 },
    )
  }

  return NextResponse.json(
    {
      ok: true,
      driver,
      date: loaded.data.date,
      tasks: loaded.data.tasks,
      fleet: loaded.data.fleet,
      fleetReady: loaded.data.fleetReady,
      skrReady: loaded.data.skrReady,
    },
    { headers: { "Cache-Control": "no-store" } },
  )
}
