import type { MetadataRoute } from "next"

/**
 * Sebelumnya tidak ada `robots.txt`: permintaan ke /robots.txt dibalas halaman
 * 404 Next.js yang membawa `noindex`. Crawler kategori jadi tidak punya apa pun
 * untuk dibaca, dan filter internet kantor (aturan "Block Uncultured URLs")
 * memblokir domain karena kategorinya kosong.
 *
 * Root sengaja dibuka agar crawler bisa mengenali situs ini. API dan halaman
 * internal tetap ditutup — isinya bukan untuk mesin pencari.
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [
      {
        userAgent: "*",
        allow: "/",
        disallow: ["/api/", "/driver", "/pre-arrival", "/skr", "/traffic"],
      },
    ],
  }
}
