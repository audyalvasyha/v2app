/** Deteksi error Supabase saat schema Pre Arrival belum diterapkan. */
export function isMissingPreArrivalTable(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  const message = String(error?.message ?? "").toLowerCase()
  return (
    error?.code === "42P01" ||
    error?.code === "PGRST205" ||
    message.includes("does not exist") ||
    message.includes("could not find the table") ||
    message.includes("schema cache")
  )
}
