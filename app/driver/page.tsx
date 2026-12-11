import { headers } from "next/headers"
import { redirect } from "next/navigation"

import { DriverHome } from "@/components/pre-arrival/driver-home"
import { getDriverSession } from "@/lib/pre-arrival/driver-auth"
import { loadDriverTasks } from "@/lib/pre-arrival/driver-tasks"
import { todayWib } from "@/lib/pre-arrival/format"
import { getSupabaseAdmin } from "@/utils/supabase-admin"

/**
 * Data awal diambil di server supaya driver langsung melihat daftar toko
 * tanpa menunggu JS termuat, lalu fetch. Setelah aksi (bukti, selesai,
 * kendala) komponen tetap menarik ulang lewat `/api/driver/tasks`.
 */
export const dynamic = "force-dynamic"

export default async function DriverPage() {
  const headerList = await headers()
  const host = (headerList.get("host") ?? "").split(":")[0].toLowerCase()
  const base = host.startsWith("driver.") ? "" : "/driver"

  const driver = await getDriverSession()
  if (!driver) redirect(`${base}/login`)

  const admin = getSupabaseAdmin()
  const date = todayWib()
  const loaded = admin ? await loadDriverTasks(admin, driver, date) : null

  return (
    <DriverHome
      initial={loaded?.ok ? { driver, ...loaded.data } : null}
      initialError={loaded && !loaded.ok ? loaded.message : null}
    />
  )
}
