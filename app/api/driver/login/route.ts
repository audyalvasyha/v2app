import { NextResponse } from "next/server"

import { getSupabaseAdmin } from "@/utils/supabase-admin"
import { isMissingPreArrivalTable } from "@/lib/pre-arrival/db"
import {
  DRIVER_COOKIE,
  createDriverSession,
  driverCookieOptions,
  isSameOrigin,
  loginPlate,
  verifyPin,
} from "@/lib/pre-arrival/driver-auth"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const MAX_ATTEMPTS = 5
const LOCK_MINUTES = 15

export async function POST(request: Request) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Origin tidak dikenal." }, { status: 403 })
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return NextResponse.json(
      { error: "SUPABASE_SERVICE_ROLE_KEY belum diset." },
      { status: 500 },
    )
  }

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: "Body harus JSON." }, { status: 400 })
  }

  const nopol = loginPlate(body.nopol)
  const pin = String(body.pin ?? "").trim()
  // PIN dibatasi agar scrypt tidak dipakai untuk CPU-DoS; nopol sudah
  // dibatasi di loginPlate (maks 20 char ternormalisasi).
  if (!nopol || !pin || pin.length > 64) {
    return NextResponse.json({ error: "Nopol dan PIN wajib diisi." }, { status: 400 })
  }

  const { data: profile, error } = await admin
    .from("driver_profiles")
    .select("id,nama,nopol,pin_hash,active,failed_attempts,locked_until")
    .eq("nopol", nopol)
    .eq("active", true)
    .maybeSingle()

  if (error) {
    const missing = isMissingPreArrivalTable(error)
    return NextResponse.json(
      {
        error: missing
          ? "Tabel driver belum ada. Jalankan supabase/sql/pre_arrival.sql di SQL Editor Supabase."
          : "Gagal memeriksa akun driver.",
      },
      { status: missing ? 503 : 500 },
    )
  }

  // Jangan bocorkan nopol mana yang terdaftar.
  if (!profile) {
    return NextResponse.json({ error: "Nopol atau PIN salah." }, { status: 401 })
  }

  if (profile.locked_until && new Date(profile.locked_until).getTime() > Date.now()) {
    return NextResponse.json(
      { error: `Terlalu banyak percobaan. Coba lagi dalam ${LOCK_MINUTES} menit.` },
      { status: 429 },
    )
  }

  if (!verifyPin(pin, profile.pin_hash)) {
    const attempts = Number(profile.failed_attempts ?? 0) + 1
    const lockUntil =
      attempts >= MAX_ATTEMPTS
        ? new Date(Date.now() + LOCK_MINUTES * 60 * 1000).toISOString()
        : null
    await admin
      .from("driver_profiles")
      .update({ failed_attempts: attempts, locked_until: lockUntil })
      .eq("id", profile.id)
    return NextResponse.json({ error: "Nopol atau PIN salah." }, { status: 401 })
  }

  await admin
    .from("driver_profiles")
    .update({ failed_attempts: 0, locked_until: null, updated_at: new Date().toISOString() })
    .eq("id", profile.id)

  const session = await createDriverSession(admin, profile.id)
  const response = NextResponse.json({
    ok: true,
    driver: { id: profile.id, nama: profile.nama, nopol: profile.nopol },
  })
  response.cookies.set({
    name: DRIVER_COOKIE,
    value: session.token,
    ...driverCookieOptions(),
  })
  return response
}
