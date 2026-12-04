import type { Metadata } from "next"

import HomeApp from "./home-client"

/**
 * Halaman root sengaja berupa server component tipis.
 *
 * Isi dasbor tetap client-side di `home-client.tsx` (menunggu sesi Supabase
 * sebelum menampilkan data), tapi HTML awal route ini harus punya isi yang
 * bisa dibaca tanpa menjalankan JavaScript. Tanpa itu crawler — termasuk
 * mesin kategori yang dipakai filter internet kantor — hanya melihat skeleton
 * "Memeriksa sesi…" dan domainnya jatuh ke kategori kosong.
 */
export const metadata: Metadata = {
  title: "Midaa - Transport Management System",
  description:
    "Midaa adalah sistem manajemen armada dan pengiriman dari pool Bagan Batu, Riau: inventaris unit, riwayat perbaikan, jadwal servis, sisa kiriman (SKR), pengiriman outbound, monitoring lalu lintas, perkiraan cuaca rute, dan Pre Arrival pengiriman ke toko. Dasbor operasional untuk tim administrasi dan driver; data internal hanya terbuka setelah login.",
  applicationName: "Midaa",
  openGraph: {
    type: "website",
    siteName: "Midaa",
    locale: "id_ID",
    title: "Midaa - Transport Management System",
    description:
      "Dasbor operasional armada dan pengiriman dari pool Bagan Batu, Riau: inventaris unit, servis, sisa kiriman, pengiriman outbound, lalu lintas, cuaca, dan Pre Arrival.",
  },
}

const ORGANIZATION_SCHEMA = {
  "@context": "https://schema.org",
  "@type": "WebApplication",
  name: "Midaa",
  alternateName: "Midaa - Transport Management System",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web",
  inLanguage: "id-ID",
  description:
    "Sistem manajemen armada dan pengiriman dari pool Bagan Batu, Riau: inventaris unit, riwayat perbaikan, jadwal servis, sisa kiriman (SKR), pengiriman outbound, monitoring lalu lintas, cuaca rute, dan Pre Arrival.",
  url: "https://www.transportbaganbatu.com/",
  email: "audialfasha@gmail.com",
  areaServed: "Indonesia",
  offers: { "@type": "Offer", price: "0", priceCurrency: "IDR" },
}

export default function Page() {
  return (
    <>
      <HomeApp />
      <noscript>
        <div className="mx-auto max-w-2xl px-6 py-16">
          <h1 className="text-2xl font-semibold tracking-tight">Midaa — Transport Management System</h1>
          <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
            Sistem manajemen armada dan pengiriman untuk operasional transportasi dari pool Bagan Batu,
            Riau, Indonesia. Mencakup inventaris unit, riwayat perbaikan dan ban, jadwal servis beserta
            pengingat email, sisa kiriman (SKR), pengiriman outbound, monitoring lalu lintas 19 rute,
            perkiraan cuaca per rute, dan Pre Arrival pengiriman ke toko.
          </p>
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Dasbor dan data pelanggan hanya terbuka untuk pengguna terdaftar. Aktifkan JavaScript di
            peramban untuk masuk, atau hubungi audialfasha@gmail.com.
          </p>
        </div>
      </noscript>
      <script
        type="application/ld+json"
        // Data terstruktur, bukan input pengguna: objeknya konstanta di berkas ini.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(ORGANIZATION_SCHEMA) }}
      />
    </>
  )
}
