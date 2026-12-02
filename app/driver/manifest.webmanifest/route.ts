import { NextResponse } from "next/server"

export const dynamic = "force-dynamic"

/**
 * Manifest mengikuti host:
 * - driver.transportbaganbatu.com / driver.localhost → start & scope "/"
 * - domain utama atau tunnel /driver                     → start "/driver", scope "/driver"
 *
 * Tanpa ini, PWA yang di-install dari subdomain membuka /driver lagi dan
 * scope-nya bisa menelan halaman dashboard.
 */
export function GET(request: Request) {
  const host = (request.headers.get("host") ?? new URL(request.url).host)
    .split(":")[0]
    .toLowerCase()
  const driverHost = host === "driver.localhost" || host.startsWith("driver.")
  const base = driverHost ? "" : "/driver"

  const manifest = {
    name: "Midaa Driver",
    short_name: "Midaa Driver",
    description: "Daftar toko, kabari via WhatsApp, dan unggah bukti pra-antar.",
    start_url: base || "/",
    scope: base || "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f4f5f7",
    theme_color: "#111315",
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any" },
    ],
  }

  return new NextResponse(JSON.stringify(manifest), {
    headers: {
      "Content-Type": "application/manifest+json",
      "Cache-Control": "public, max-age=3600",
      Vary: "Host",
    },
  })
}
