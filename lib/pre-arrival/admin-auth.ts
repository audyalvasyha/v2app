import { NextResponse } from "next/server"
import type { SupabaseClient } from "@supabase/supabase-js"

import { requireUserClient } from "@/lib/ai/user-client"
import { roleForUser } from "@/lib/roles"
import { getSupabaseAdmin } from "@/utils/supabase-admin"

export { isMissingPreArrivalTable } from "./db"

export type PreArrivalAdminAuth =
  | { ok: true; admin: SupabaseClient; userId: string; email: string }
  | { ok: false; response: NextResponse }



/**
 * Admin Pre Arrival wajib login Supabase Auth DAN berperan admin.
 * Query app_users memakai klien milik user (RLS hanya memperlihatkan barisnya
 * sendiri); data bisnis tetap dibaca lewat service role setelah lolos cek ini.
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

  // Filter eksplisit ke baris milik user ini. RLS sudah membatasi ke
  // baris sendiri, tapi tanpa filter row pertama tabel lain bisa kepilih
  // bila policy berubah longgar.
  const { data: row, error } = await auth.value.client
    .from("app_users")
    .select("role")
    .eq("email", email)
    .maybeSingle()

  if (error) {
    // Fail-closed: hanya admin utama yang tetap boleh saat app_users bermasalah.
    if (roleForUser(email, null) !== "admin") {
      return {
        ok: false,
        response: NextResponse.json({ error: "Akses admin diperlukan." }, { status: 403 }),
      }
    }
  }

  const role = roleForUser(email, row?.role)
  if (role !== "admin") {
    return {
      ok: false,
      response: NextResponse.json({ error: "Akses admin diperlukan." }, { status: 403 }),
    }
  }

  return { ok: true, admin, userId: auth.value.userId, email }
}

