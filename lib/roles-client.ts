import { supabase } from "@/utils/supabase"
import { normalizeRole, roleForUser, type AppRole } from "@/lib/roles"

export interface SessionRoleInfo {
    role: AppRole
    displayName: string | null
}

/**
 * Ambil peran user yang sedang login lewat `/api/me/role` (server membaca
 * `public.users` dengan service role). Gagal/jaringan putus → fail-closed:
 * admin utama tetap Super Admin, user lain terbatas.
 */
export async function fetchSessionRole(accessToken?: string | null): Promise<SessionRoleInfo> {
    let email: string | undefined
    let token = accessToken ?? null

    try {
        const { data } = await supabase.auth.getSession()
        email = data.session?.user.email?.trim().toLowerCase()
        if (!token) token = data.session?.access_token ?? null
    } catch {
        // Env Supabase belum siap — jatuh ke fallback di bawah.
    }

    if (!token) return { role: roleForUser(email, null), displayName: null }

    try {
        const response = await fetch("/api/me/role", {
            headers: { Authorization: `Bearer ${token}` },
            cache: "no-store",
        })
        if (!response.ok) return { role: roleForUser(email, null), displayName: null }

        const body = (await response.json()) as { role?: unknown; displayName?: unknown }
        return {
            role: normalizeRole(body.role),
            displayName:
                typeof body.displayName === "string" && body.displayName.trim()
                    ? body.displayName.trim()
                    : null,
        }
    } catch {
        return { role: roleForUser(email, null), displayName: null }
    }
}
