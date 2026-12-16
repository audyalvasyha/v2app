/**
 * Peran user aplikasi & menu yang boleh dibuka.
 *
 * Sumber peran: kolom `role` di tabel `public.users`, dipetakan per email
 * Supabase Auth. Nilai role di tabel:
 *   "Super Admin"       → semua menu (termasuk Analisa)
 *   "Supervisor"        → semua menu kecuali Analisa
 *   "Field Koordinator" → menu operasional (sama dengan terbatas)
 * Nilai kosong / tidak dikenal jatuh ke `terbatas` (fail-closed).
 *
 * Catatan penting: pembatasan di sini juga dijaga RLS. Tabel bengkel/biaya
 * (equipment, maintenance_histories, service_logs) hanya bisa dibaca Super
 * Admin dan Supervisor lewat helper is_app_admin(); SKR, outbound, dan
 * customers tetap terbuka untuk role terbatas. Jangan mengandalkan menu saja.
 */

import type { View } from "@/components/templates/dashboard-layout"

export type AppRole = "super_admin" | "supervisor" | "field_koordinator" | "terbatas"

/** Admin utama — dipakai sebagai penerima default reminder & fallback saat data peran gagal dibaca. */
export const PRIMARY_ADMIN_EMAIL = "audyal.vasyah@pekanbaru-dr.com"

export const ROLE_LABEL: Record<AppRole, string> = {
    super_admin: "Super Admin",
    supervisor: "Supervisor",
    field_koordinator: "Field Koordinator",
    terbatas: "Terbatas",
}

export const ALL_VIEWS: readonly View[] = [
    "dashboard",
    "tugas",
    "review",
    "equipment",
    "maintenance",
    "monitoring",
    "skr",
    "pengiriman",
    "pre-arrival",
    "ban",
    "weather",
    "traffic",
    "analisa",
    "about",
]

/**
 * Menu untuk role "terbatas" / Field Koordinator: operasional harian +
 * follow-up komplain. Tanpa Dashboard, Review, Analisa, data bengkel/biaya
 * (Equipment, Histories, Monitoring, Ban), dan Pre Arrival. Halaman awal jatuh
 * ke Complaint Board.
 */
const LIMITED_VIEWS: readonly View[] = [
    "tugas",
    "skr",
    "pengiriman",
    "weather",
    "traffic",
    "about",
]

/** Supervisor: semua menu kecuali Analisa. */
const SUPERVISOR_VIEWS: readonly View[] = ALL_VIEWS.filter((view) => view !== "analisa")

/** Nilai dari database → peran yang dikenal. Nilai aneh jatuh ke yang paling aman. */
export function normalizeRole(value: unknown): AppRole {
    const key = String(value ?? "").trim().toLowerCase()
    if (key === "super admin" || key === "super_admin") return "super_admin"
    if (key === "supervisor") return "supervisor"
    if (key === "field koordinator" || key === "field_koordinator") return "field_koordinator"
    return "terbatas"
}

/**
 * Role efektif user dari kolom `users.role`.
 *
 * `storedRole == null` berarti data peran tidak terbaca (tabel/API bermasalah):
 * admin utama tetap dianggap Super Admin agar tidak terkunci saat migrasi,
 * user lain jatuh ke terbatas. Baris yang ada tetapi role-nya kosong tetap
 * terbatas — menghapus role di tabel benar-benar mencabut akses.
 */
export function roleForUser(email: string | null | undefined, storedRole: unknown): AppRole {
    if (storedRole == null) {
        const normalizedEmail = (email ?? "").trim().toLowerCase()
        return normalizedEmail === PRIMARY_ADMIN_EMAIL ? "super_admin" : "terbatas"
    }
    return normalizeRole(storedRole)
}

export function allowedViews(role: AppRole): View[] {
    if (role === "super_admin") return [...ALL_VIEWS]
    if (role === "supervisor") return [...SUPERVISOR_VIEWS]
    return [...LIMITED_VIEWS]
}

export function canView(role: AppRole, view: View): boolean {
    return allowedViews(role).includes(view)
}

/**
 * Role dengan akses penuh data operasional & admin (kecuali Analisa untuk
 * Supervisor): boleh membaca data bengkel/biaya, Pre Arrival, import SKR,
 * dan menghapus semua tugas. Harus sama dengan `is_app_admin()` /
 * `is_task_admin()` / `upsert_skr_detail()` di SQL.
 */
export function isAdminRole(role: AppRole): boolean {
    return role === "super_admin" || role === "supervisor"
}
