import { NextResponse } from "next/server"

import { getSupabaseAdmin } from "@/utils/supabase-admin"
import { getDriverSession, isSameOrigin } from "@/lib/pre-arrival/driver-auth"
import { todayWib } from "@/lib/pre-arrival/format"
import { isFleetJenis } from "@/lib/pre-arrival/types"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const COLUMNS =
  "id,tanggal,freight_order,nopol,jenis,alasan,note,active,started_at,ended_at"

/**
 * Status armada level FO: satu kendala/menginap menutup semua sisa toko pada
 * FO itu. Dipisah dari /tasks/[id]/action karena bukan milik satu toko.
 */
export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Origin tidak dikenal." }, { status: 403 })
  }

  const driver = await getDriverSession()
  if (!driver) {
    return NextResponse.json({ error: "Sesi driver berakhir. Silakan masuk ulang." }, { status: 401 })
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY belum diset." }, { status: 500 })
  }

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: "Body harus JSON." }, { status: 400 })
  }

  const action = String(body.action ?? "")
  const now = new Date().toISOString()

  try {
    if (action === "start") {
      const freightOrder = String(body.freight_order ?? "").trim()
      const tanggal = String(body.tanggal ?? todayWib())
      const jenis = body.jenis
      const note =
        typeof body.note === "string" ? body.note.trim().slice(0, 500) || null : null

      if (!freightOrder || freightOrder.length > 40) {
        return NextResponse.json({ error: "Freight order tidak valid." }, { status: 400 })
      }
      if (!DATE_RE.test(tanggal)) {
        return NextResponse.json({ error: "Format tanggal harus YYYY-MM-DD." }, { status: 400 })
      }
      if (!isFleetJenis(jenis)) {
        return NextResponse.json({ error: "Jenis kendala tidak dikenal." }, { status: 400 })
      }
      if (jenis === "kendala_armada" && (!note || note.length < 3)) {
        return NextResponse.json(
          { error: "Tulis kendalanya dulu, misal: ban dalam pecah." },
          { status: 400 },
        )
      }

      // Sudah aktif? Kembalikan baris yang ada; jangan dobel.
      const { data: existing, error: findError } = await admin
        .from("pre_arrival_fleet_events")
        .select(COLUMNS)
        .eq("tanggal", tanggal)
        .eq("freight_order", freightOrder)
        .eq("nopol", driver.nopol)
        .eq("jenis", jenis)
        .eq("active", true)
        .maybeSingle()
      if (findError) throw findError
      if (existing) return NextResponse.json({ ok: true, event: existing })

      const { data, error } = await admin
        .from("pre_arrival_fleet_events")
        .insert({
          tanggal,
          freight_order: freightOrder,
          nopol: driver.nopol,
          jenis,
          alasan: note,
          note,
          active: true,
          started_at: now,
          created_by: `driver:${driver.id}`,
        })
        .select(COLUMNS)
        .maybeSingle()
      if (error) throw error

      return NextResponse.json({ ok: true, event: data })
    }

    if (action === "end") {
      const id = String(body.id ?? "")
      if (!UUID_RE.test(id)) {
        return NextResponse.json({ error: "Kendala tidak ditemukan." }, { status: 404 })
      }
      const { data, error } = await admin
        .from("pre_arrival_fleet_events")
        .update({ active: false, ended_at: now })
        .eq("id", id)
        .eq("nopol", driver.nopol)
        .eq("active", true)
        .select(COLUMNS)
        .maybeSingle()
      if (error) throw error
      if (!data) {
        return NextResponse.json({ error: "Kendala sudah ditutup." }, { status: 409 })
      }
      return NextResponse.json({ ok: true, event: data })
    }

    return NextResponse.json({ error: "Aksi tidak dikenal." }, { status: 400 })
  } catch (error) {
    const code = (error as { code?: string } | null)?.code
    console.error("[pre-arrival/driver-fleet] gagal:", error)
    return NextResponse.json(
      {
        error:
          code === "42P01"
            ? "Tabel status armada belum ada. Jalankan ulang supabase/sql/pre_arrival.sql."
            : code === "23505"
              ? "Status armada untuk FO ini sudah aktif."
              : "Gagal menyimpan status armada. Coba lagi.",
      },
      { status: 503 },
    )
  }
}
