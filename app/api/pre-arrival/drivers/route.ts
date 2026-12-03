import { NextResponse } from "next/server"

import { hashPin } from "@/lib/pre-arrival/driver-auth"
import {
  isMissingPreArrivalTable,
  requirePreArrivalAdmin,
} from "@/lib/pre-arrival/admin-auth"
import { normalizePlate } from "@/lib/pre-arrival/format"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const DRIVER_COLUMNS = "id,nama,nopol,active,created_at,updated_at"
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function GET(request: Request) {
  const auth = await requirePreArrivalAdmin(request)
  if (!auth.ok) return auth.response

  const { data, error } = await auth.admin
    .from("driver_profiles")
    .select(DRIVER_COLUMNS)
    .order("nopol", { ascending: true })

  if (error) {
    return NextResponse.json(
      {
        error: isMissingPreArrivalTable(error)
          ? "Tabel driver belum ada. Jalankan supabase/sql/pre_arrival.sql."
          : "Gagal memuat driver.",
      },
      { status: isMissingPreArrivalTable(error) ? 503 : 500 },
    )
  }
  return NextResponse.json({ ok: true, drivers: data ?? [] })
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

  const id = typeof body.id === "string" && body.id.length <= 100 ? body.id : null
  const nopol = normalizePlate(String(body.nopol ?? "").slice(0, 64))
  const nama = String(body.nama ?? "").trim().slice(0, 100)
  if (nopol.length > 20) {
    return NextResponse.json({ error: "Nopol terlalu panjang." }, { status: 400 })
  }
  const resetPin = body.resetPin === true
  const now = new Date().toISOString()

  if (id) {
    const update: Record<string, unknown> = { updated_at: now }
    if (nopol) update.nopol = nopol
    if (nama) update.nama = nama
    if (typeof body.active === "boolean") update.active = body.active
    if (resetPin) {
      update.pin_hash = hashPin("123")
      update.failed_attempts = 0
      update.locked_until = null
    }
    if (!nopol && !nama && typeof body.active !== "boolean" && !resetPin) {
      return NextResponse.json({ error: "Tidak ada perubahan." }, { status: 400 })
    }

    const { data, error } = await auth.admin
      .from("driver_profiles")
      .update(update)
      .eq("id", id)
      .select(DRIVER_COLUMNS)
      .maybeSingle()

    if (error) {
      const duplicate = error.code === "23505"
      return NextResponse.json(
        { error: duplicate ? "Nopol sudah dipakai driver lain." : "Gagal memperbarui driver." },
        { status: duplicate ? 409 : 500 },
      )
    }
    if (!data) return NextResponse.json({ error: "Driver tidak ditemukan." }, { status: 404 })
    return NextResponse.json({ ok: true, driver: data })
  }

  if (!nopol || !nama) {
    return NextResponse.json({ error: "Nopol dan nama wajib diisi." }, { status: 400 })
  }

  const { data, error } = await auth.admin
    .from("driver_profiles")
    .insert({
      nama,
      nopol,
      pin_hash: hashPin("123"),
      active: true,
    })
    .select(DRIVER_COLUMNS)
    .single()

  if (error) {
    const duplicate = error.code === "23505"
    return NextResponse.json(
      { error: duplicate ? "Nopol sudah terdaftar." : "Gagal membuat driver." },
      { status: duplicate ? 409 : 500 },
    )
  }
  return NextResponse.json({ ok: true, driver: data })
}

/** Hapus driver. Task lama tetap ada: driver_id jadi null, nopol & nama tetap tersimpan. */
export async function DELETE(request: Request) {
  const auth = await requirePreArrivalAdmin(request)
  if (!auth.ok) return auth.response

  const id = new URL(request.url).searchParams.get("id")?.trim() ?? ""
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "ID driver tidak valid." }, { status: 400 })
  }

  const { data, error } = await auth.admin
    .from("driver_profiles")
    .delete()
    .eq("id", id)
    .select("id")
    .maybeSingle()

  if (error) {
    return NextResponse.json(
      {
        error: isMissingPreArrivalTable(error)
          ? "Tabel driver belum ada. Jalankan supabase/sql/pre_arrival.sql."
          : "Gagal menghapus driver.",
      },
      { status: isMissingPreArrivalTable(error) ? 503 : 500 },
    )
  }
  if (!data) return NextResponse.json({ error: "Driver tidak ditemukan." }, { status: 404 })
  return NextResponse.json({ ok: true, id: data.id })
}
