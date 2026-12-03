/** Nopol ternormalisasi: "B 9050 SXV" → "B9050SXV". */
export function normalizePlate(raw: string | null | undefined): string {
  return String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
}

/**
 * Nama toko untuk perbandingan longgar:
 * "TK. PUTRI KEMBAR" dan "Toko Putri Kembar" sama-sama → "PUTRI KEMBAR".
 *
 * Awalan seperti TK/KD/KEDAI/PT/CV/UD/TOKO tidak mengubah identitas toko,
 * jadi dibuang. "Kedai Afifah" dan "KD. AFIFAH" harus dianggap sama.
 * "PUTRA" vs "PUTRI" tetap berbeda — sengaja, karena itu bisa toko lain.
 */
export function normalizeCustomerName(raw: string | null | undefined): string {
  return String(raw ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .split(" ")
    .map((token) => token.trim())
    .filter(
      (token) =>
        token && !["TK", "KD", "KEDAI", "PT", "CV", "UD", "TOKO"].includes(token),
    )
    .join(" ")
    .trim()
}

/**
 * Nomor WhatsApp Indonesia → format internasional tanpa "+", mis. 628123456789.
 * Nomor rumah/kantor (021...) dianggap tidak valid untuk wa.me.
 */
export function normalizeWhatsAppPhone(raw: string | null | undefined): {
  phone: string | null
  valid: boolean
} {
  let digits = String(raw ?? "").replace(/\D/g, "")
  if (!digits) return { phone: null, valid: false }

  // Beberapa master menyimpan "620812..." (0 dobel setelah kode negara).
  if (digits.startsWith("620")) digits = `62${digits.slice(3)}`
  else if (digits.startsWith("0")) digits = `62${digits.slice(1)}`
  else if (digits.startsWith("8")) digits = `62${digits}`

  if (!/^628\d{7,11}$/.test(digits)) return { phone: digits, valid: false }
  return { phone: digits, valid: true }
}

/** Tanggal hari ini di WIB dalam format YYYY-MM-DD (bukan UTC). */
export function todayWib(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Jakarta",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date())
}

/** Timestamp ISO → "01 Des 2026, 14.05 WIB" untuk riwayat audit. */
export function formatDateTimeWib(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return iso
  const formatted = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date)
  return `${formatted} WIB`
}

/** "2026-12-01" → "01 Des 2026" untuk tampilan. */
export function formatDateShort(iso: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) return iso
  const [, year, month, day] = match
  const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"]
  return `${day} ${months[Number(month) - 1] ?? month} ${year}`
}

