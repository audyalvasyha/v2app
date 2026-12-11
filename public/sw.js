/* Service worker Midaa Driver.
 *
 * Yang di-cache hanya aset statis: file /_next/static, font, dan ikon.
 * Isinya sama untuk semua driver dan tidak berisi data toko.
 *
 * `/api/*` dan halaman HTML tetap network-only. Respons API memuat nomor
 * telepon toko dan status kiriman (PII), jadi jangan pernah disimpan.
 */
const CACHE_VERSION = "midaa-static-v1"
// Manifest bisa berada di /driver atau di root (subdomain driver), jadi
// kegagalan precache diabaikan.
const PRECACHE = ["/driver/manifest.webmanifest"]

function isStaticAsset(url) {
  if (url.pathname.startsWith("/api/")) return false
  if (url.pathname.startsWith("/_next/static/")) return true
  if (url.pathname.startsWith("/fonts/")) return true
  return /\.(?:js|css|woff2?|png|svg|ico|webp|jpg)$/.test(url.pathname)
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => Promise.allSettled(PRECACHE.map((path) => cache.add(path))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key !== CACHE_VERSION).map((key) => caches.delete(key))),
      )
      .then(() => self.clients.claim()),
  )
})

/** Cache dulu, jaringan belakangan; aset Next.js punya hash di nama file. */
async function cacheFirst(request) {
  const cache = await caches.open(CACHE_VERSION)
  const cached = await cache.match(request)
  if (cached) return cached

  const response = await fetch(request)
  if (response.ok) cache.put(request, response.clone())
  return response
}

self.addEventListener("fetch", (event) => {
  const request = event.request
  if (request.method !== "GET") return

  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (!isStaticAsset(url)) return

  event.respondWith(cacheFirst(request))
})
