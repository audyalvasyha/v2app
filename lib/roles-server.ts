import type { SupabaseClient } from "@supabase/supabase-js"

import { roleForUser, type AppRole } from "@/lib/roles"
import { getSupabaseAdmin } from "@/utils/supabase-admin"

export interface UserRoleInfo {
    role: AppRole
    displayName: string | null
}

interface UserRow {
    email?: string | null
    role?: string | null
    full_name?: string | null
}

/**
 * Baca peran + nama tampilan dari `public.users` berdasarkan email yang
 * SUDAH diverifikasi Supabase Auth. Hanya dipanggil dari server karena
 * memakai service role; tabel `users` tidak dibuka untuk anon/authenticated.
 *
 * Gagal membaca (env kosong, tabel error, jaringan) → fallback fail-closed:
 * admin utama tetap Super Admin, user lain terbatas.
 */
export async function lookupUserRole(
    email: string,
    client?: SupabaseClient | null,
): Promise<UserRoleInfo> {
    const normalizedEmail = (email ?? "").trim().toLowerCase()
    if (!normalizedEmail) return { role: "terbatas", displayName: null }

    const admin = client ?? getSupabaseAdmin()
    if (!admin) return { role: roleForUser(normalizedEmail, null), displayName: null }

    try {
        // `ilike` supaya email di tabel yang hurufnya beda tetap ketemu;
        // hasilnya disaring lagi persis (case-insensitive) di bawah agar
        // karakter `_` / `%` di email tidak berlaku sebagai wildcard.
        const { data, error } = await admin
            .from("users")
            .select("email,role,full_name")
            .ilike("email", normalizedEmail)
            .limit(50)
        if (error) return { role: roleForUser(normalizedEmail, null), displayName: null }

        const row = ((data ?? []) as UserRow[]).find(
            (item) => String(item.email ?? "").trim().toLowerCase() === normalizedEmail,
        )
        if (!row) return { role: roleForUser(normalizedEmail, null), displayName: null }

        const displayName = String(row.full_name ?? "").trim() || null
        return {
            role: roleForUser(normalizedEmail, row.role ?? ""),
            displayName,
        }
    } catch {
        return { role: roleForUser(normalizedEmail, null), displayName: null }
    }
}
