import { cookies } from "next/headers"
import { NextResponse } from "next/server"

import { getSupabaseAdmin } from "@/utils/supabase-admin"
import {
  DRIVER_COOKIE,
  driverCookieOptions,
  revokeDriverSession,
} from "@/lib/pre-arrival/driver-auth"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST() {
  const token = (await cookies()).get(DRIVER_COOKIE)?.value
  const admin = getSupabaseAdmin()
  if (token && admin) {
    await revokeDriverSession(admin, token)
  }

  const response = NextResponse.json({ ok: true })
  response.cookies.set({
    name: DRIVER_COOKIE,
    value: "",
    ...driverCookieOptions(),
    maxAge: 0,
  })
  return response
}
