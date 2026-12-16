import { NextResponse } from "next/server"

import { requireUserClient } from "@/lib/ai/user-client"
import { lookupUserRole } from "@/lib/roles-server"

/**
 * Peran & nama tampilan user yang sedang login, dibaca dari `public.users`
 * oleh server (service role). Browser tidak perlu — dan tidak diberi — akses
 * SELECT ke tabel `users`.
 */

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
    const auth = await requireUserClient(request)
    if (!auth.ok) return auth.response

    const email = auth.value.email
    if (!email) {
        return NextResponse.json({ error: "Sesi tidak valid." }, { status: 401 })
    }

    const info = await lookupUserRole(email)
    return NextResponse.json(info, { headers: { "Cache-Control": "no-store" } })
}
