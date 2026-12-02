/* Service worker minimal Midaa Driver — network-only.
 * Tidak ada cache API karena respons berisi nomor telepon toko (PII).
 * Tujuan: memenuhi syarat installability PWA tanpa menyimpan data sensitif.
 */
self.addEventListener("install", () => {
  self.skipWaiting()
})

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim())
})

self.addEventListener("fetch", (event) => {
  const request = event.request
  if (request.method !== "GET") return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith("/api/")) return

  // Network-only: jangan fallback ke cache untuk data operasional.
  event.respondWith(fetch(request))
})
