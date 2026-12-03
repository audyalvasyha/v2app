import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto"
import { cookies } from "next/headers"
import type { SupabaseClient } from "@supabase/supabase-js"

import { getSupabaseAdmin } from "@/utils/supabase-admin"
import { normalizePlate } from "./format"
import type { DriverSessionInfo } from "./types"

/**
 * Auth PWA driver tanpa Supabase Auth:
 *   nopol + PIN → sesi acak di cookie HttpOnly → hash token di DB.
 *
 * Rute driver memakai service role, tetapi selalu memfilter dengan driver_id
 * dari sesi ini. Jangan pernah menerima driver_id dari body/query client.
 */

export const DRIVER_COOKIE = "midaa_driver_session"
export const DRIVER_SESSION_HOURS = 12

export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString("hex")
  const hash = scryptSync(pin, salt, 64).toString("hex")
  return `scrypt$${salt}$${hash}`
}

export function verifyPin(pin: string, stored: string): boolean {
  const [scheme, salt, hex] = stored.split("$")
  if (scheme !== "scrypt" || !salt || !hex) return false
  try {
    const expected = Buffer.from(hex, "hex")
    const actual = scryptSync(pin, salt, expected.length)
    return expected.length === actual.length && timingSafeEqual(expected, actual)
  } catch {
    return false
  }
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex")
}

export function newSessionToken(): string {
  return randomBytes(32).toString("base64url")
}

export function driverCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: DRIVER_SESSION_HOURS * 60 * 60,
  }
}

export async function createDriverSession(
  admin: SupabaseClient,
  driverId: string,
): Promise<{ token: string; expiresAt: string }> {
  const token = newSessionToken()
  const expiresAt = new Date(Date.now() + DRIVER_SESSION_HOURS * 60 * 60 * 1000).toISOString()
  const { error } = await admin.from("driver_sessions").insert({
    driver_id: driverId,
    token_hash: hashToken(token),
    expires_at: expiresAt,
  })
  if (error) throw new Error(error.message)
  return { token, expiresAt }
}

export async function revokeDriverSession(
  admin: SupabaseClient,
  token: string,
): Promise<void> {
  await admin
    .from("driver_sessions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("token_hash", hashToken(token))
    .is("revoked_at", null)
}

/** Sesi driver dari cookie. Null jika tidak ada/expired/revoked/nonaktif. */
export async function getDriverSession(): Promise<DriverSessionInfo | null> {
  const token = (await cookies()).get(DRIVER_COOKIE)?.value
  if (!token) return null

  const admin = getSupabaseAdmin()
  if (!admin) return null

  const { data, error } = await admin
    .from("driver_sessions")
    .select("driver_id,expires_at,revoked_at,driver_profiles(id,nama,nopol,active)")
    .eq("token_hash", hashToken(token))
    .maybeSingle()

  if (error || !data || data.revoked_at) return null
  if (new Date(data.expires_at).getTime() <= Date.now()) return null

  const profile = Array.isArray(data.driver_profiles)
    ? data.driver_profiles[0]
    : data.driver_profiles

  if (!profile?.active) return null
  return { id: profile.id, nama: profile.nama, nopol: profile.nopol }
}

/** Tolak mutasi lintas-origin; SameSite=Lax adalah lapisan pertama. */
export function isSameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin")
  if (!origin) return true
  try {
    const originHost = new URL(origin).host.toLowerCase()
    // Di balik proxy/tunnel, host asli bisa ada di x-forwarded-host.
    const forwarded = request.headers.get("x-forwarded-host")?.split(",")[0].trim().toLowerCase()
    const host = (request.headers.get("host") ?? "").split(",")[0].trim().toLowerCase()
    return originHost === host || (forwarded !== undefined && forwarded !== "" && originHost === forwarded)
  } catch {
    return false
  }
}

export function loginPlate(raw: unknown): string {
  // Batasi input mentah sebelum normalisasi agar scrypt/normalisasi
  // tidak dipakai untuk CPU-DoS dengan string raksasa.
  const text = typeof raw === "string" ? raw : ""
  if (text.length > 64) return ""
  const plate = normalizePlate(text)
  return plate.length > 20 ? "" : plate
}
