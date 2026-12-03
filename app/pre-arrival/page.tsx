import { redirect } from "next/navigation"

/**
 * URL lama /pre-arrival dipertahankan sebagai redirect ke menu Pre Arrival
 * di dalam dashboard utama — tidak ada lagi halaman terpisah.
 */
export default function PreArrivalPage() {
  redirect("/?view=pre-arrival")
}
