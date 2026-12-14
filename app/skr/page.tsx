import { redirect } from "next/navigation"

/**
 * /skr bukan halaman sendiri, hanya pintu masuk panel import.
 *
 * Di domain skr.transportbaganbatu.com middleware sudah me-rewrite root ke
 * /skr/input. Halaman ini menutup akses langsung lewat /skr di domain lain
 * (domain utama atau URL *.vercel.app) supaya tidak berakhir 404.
 */
export default function SkrIndexPage() {
    redirect("/skr/input")
}
