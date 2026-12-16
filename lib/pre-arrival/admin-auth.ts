import { NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"

import { requireUserClient } from "@/lib/ai/user-client"
import { isAdminRole } from "@/lib/roles"
import { lookupUserRole } from "@/lib/roles-server"
import { getSupabaseAdmin } from "@/utils/supabase-admin"

export { isMissingPreArrivalTable } from "./db"

export type PreArrivalAdminAuth =
  | { ok: true; admin: SupabaseClient; userId: string; email: string }
  | { ok: false; response: NextResponse }



/**
 * Admin Pre Arrival wajib login Supabase Auth DAN berperan admin
 * (Super Admin atau Supervisor — lihat lib/roles.ts). Peran dibaca dari
 * `public.users` lewat service role setelah token user tervalidasi; data
 * bisnis juga dibaca lewat service role setelah lolos cek ini.
 */
export async function requirePreArrivalAdmin(request: Request): Promise<PreArrivalAdminAuth> {
  const auth = await requireUserClient(request)
  if (!auth.ok) return { ok: false, response: auth.response }

  // Email diambil dari sesi yang SUDAH divalidasi requireUserClient
  // (auth.getUser), bukan dari decode JWT mentah — payload yang di-decode
  // tanpa verifikasi signature bisa dipalsukan client.
  const email = auth.value.email
  if (!email) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 }),
    }
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "SUPABASE_SERVICE_ROLE_KEY belum diset di environment server." },
        { status: 500 },
      ),
    }
  }

  const { role } = await lookupUserRole(email, admin)
  if (!isAdminRole(role)) {
    return {
      ok: false,
      response: NextResponse.json({ error: "Akses admin diperlukan." }, { status: 403 }),
    }
  }

  return { ok: true, admin, userId: auth.value.userId, email }
}
