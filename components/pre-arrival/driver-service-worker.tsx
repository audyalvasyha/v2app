"use client"

import { useEffect } from "react"

/**
 * Service worker hanya untuk halaman driver. Di domain utama scope dibatasi
 * ke /driver supaya dashboard tidak ikut dikendalikan. Tidak ada cache API
 * (data toko/telepon adalah PII); SW ini network-only dan hanya memenuhi
 * syarat installability PWA.
 */
export function DriverServiceWorker({ base }: { base: string }) {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return
    navigator.serviceWorker
      .register("/sw.js", { scope: base || "/" })
      .catch(() => {
        // PWA tetap bisa dipakai lewat browser walau registrasi gagal.
      })
  }, [base])

  return null
}
