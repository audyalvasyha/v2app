import { NextResponse, type NextRequest } from "next/server"

/**
 * Rewriting subdomain untuk sub-app import SKR.
 *
 * skr.transportbaganbatu.com/  →  pindah ke /skr/input (halaman login + upload CSV)
 * transportbaganbatu.com / www / localhost → dashboard utama, tak tersentuh.
 *
 * Middleware ini hanya memindahkan alamat root subdomain; alamat di address
 * bar ikut berubah ke /skr/input.
 */
export function middleware(request: NextRequest) {
    const host = request.headers.get("host") ?? ""
    const bare = host.split(":")[0].toLowerCase() // buang port di dev

    // Subdomain PWA driver: root, login, dan aset halaman driver.
    // API tetap dilayani apa adanya (fetch relatif dari PWA).
    if (bare === "driver.transportbaganbatu.com" || bare === "driver.localhost") {
        const { pathname, search } = request.nextUrl
        if (pathname.startsWith("/api") || pathname.startsWith("/_next")) {
            return NextResponse.next()
        }
        if (pathname === "/driver" || pathname.startsWith("/driver/")) {
            return NextResponse.next()
        }

        const url = request.nextUrl.clone()
        url.pathname = pathname === "/" ? "/driver" : `/driver${pathname}`
        url.search = search
        return NextResponse.rewrite(url)
    }

    if (bare === "skr.transportbaganbatu.com") {
        const { pathname, search } = request.nextUrl
        // API tetap dilayani apa adanya: halaman import memanggil
        // /api/me/role untuk membaca peran user yang login.
        if (pathname.startsWith("/api")) return NextResponse.next()
        // Sudah di dalam /skr/* biarkan lewat (aset, halaman import, dsb.)
        if (pathname.startsWith("/skr")) return NextResponse.next()

        // Root subdomain diarahkan (bukan di-rewrite). Rewrite ke halaman
        // statis sempat menyajikan 404 dari cache CDN walau halamannya ada,
        // jadi alamat di address bar sekarang ikut pindah ke /skr/input.
        const url = request.nextUrl.clone()
        url.pathname = "/skr/input"
        url.search = search
        return NextResponse.redirect(url, 307)
    }

    return NextResponse.next()
}

export const config = {
    // Lewati aset statis & file internal Next.js
    matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|svg|ico|css|js|woff2?)$).*)"],
}
