import type { Metadata, Viewport } from "next"
import type { ReactNode } from "react"
import { headers } from "next/headers"

import { DriverBaseProvider } from "@/components/pre-arrival/driver-base"
import { DriverServiceWorker } from "@/components/pre-arrival/driver-service-worker"

export const metadata: Metadata = {
  title: "Midaa Driver",
  description: "Daftar toko, kabari via WhatsApp, dan unggah bukti pra-antar.",
  manifest: "/driver/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Midaa Driver",
  },
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // Wajib agar env(safe-area-inset-*) aktif di PWA standalone; tanpa ini
  // baris judul header bisa berada di bawah status bar HP.
  viewportFit: "cover",
  themeColor: "#111315",
}

export default async function DriverLayout({ children }: { children: ReactNode }) {
  const headerList = await headers()
  const host = (headerList.get("host") ?? "").split(":")[0].toLowerCase()
  const base = host.startsWith("driver.") ? "" : "/driver"

  return (
    <DriverBaseProvider base={base}>
      <DriverServiceWorker base={base} />
      <div className="min-h-[100dvh] bg-background">{children}</div>
    </DriverBaseProvider>
  )
}
