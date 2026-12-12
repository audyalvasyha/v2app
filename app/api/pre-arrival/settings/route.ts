import { NextResponse } from "next/server"

import { requirePreArrivalAdmin } from "@/lib/pre-arrival/admin-auth"
import {
  isAppSettingKey,
  readAppSettings,
  writeAppSetting,
} from "@/lib/pre-arrival/settings"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/** Admin membaca semua pengaturan Pre Arrival. */
export async function GET(request: Request) {
  const auth = await requirePreArrivalAdmin(request)
  if (!auth.ok) return auth.response

  const state = await readAppSettings(auth.admin)
  return NextResponse.json(
    { ok: true, settings: state.settings, ready: state.ready },
    { headers: { "Cache-Control": "no-store" } },
  )
}

/** Admin mengubah satu pengaturan: { key, value }. */
export async function PATCH(request: Request) {
  const auth = await requirePreArrivalAdmin(request)
  if (!auth.ok) return auth.response

  const body = (await request.json().catch(() => null)) as {
    key?: unknown
    value?: unknown
  } | null

  if (!body || !isAppSettingKey(body.key) || typeof body.value !== "boolean") {
    return NextResponse.json(
      { error: "Body harus berisi key yang dikenal dan value boolean." },
      { status: 400 },
    )
  }

  const saved = await writeAppSetting(auth.admin, body.key, body.value, auth.email)
  if (!saved.ok) {
    return NextResponse.json({ error: saved.message }, { status: saved.missing ? 503 : 500 })
  }

  return NextResponse.json({ ok: true, settings: { [body.key]: body.value } })
}
