import type { SupabaseClient } from "@supabase/supabase-js"

/**
 * Pengaturan aplikasi di tabel `app_settings` (lihat
 * supabase/sql/app_settings.sql). Admin mengubahnya dari dashboard;
 * server membacanya saat menyiapkan data.
 */

export const APP_SETTING_KEYS = ["driver_carry_over"] as const
export type AppSettingKey = (typeof APP_SETTING_KEYS)[number]

/** Nilai yang dipakai bila admin belum pernah mengubah pengaturan. */
export const APP_SETTING_DEFAULTS: Record<AppSettingKey, boolean> = {
  driver_carry_over: false,
}

export function isAppSettingKey(value: unknown): value is AppSettingKey {
  return typeof value === "string" && (APP_SETTING_KEYS as readonly string[]).includes(value)
}

export interface AppSettingsState {
  settings: Record<AppSettingKey, boolean>
  /** false = tabel app_settings belum dibuat; semua nilai pakai default. */
  ready: boolean
}

export async function readAppSettings(admin: SupabaseClient): Promise<AppSettingsState> {
  const settings = { ...APP_SETTING_DEFAULTS }
  const { data, error } = await admin
    .from("app_settings")
    .select("key,value")
    .in("key", [...APP_SETTING_KEYS])

  if (error) return { settings, ready: false }

  for (const row of (data ?? []) as { key: string; value: unknown }[]) {
    if (isAppSettingKey(row.key)) settings[row.key] = row.value === true
  }
  return { settings, ready: true }
}

/** Baca satu pengaturan; tabel yang belum ada dianggap default. */
export async function readAppSetting(
  admin: SupabaseClient,
  key: AppSettingKey,
): Promise<boolean> {
  const { settings } = await readAppSettings(admin)
  return settings[key]
}

export type WriteSettingResult =
  | { ok: true }
  | { ok: false; missing: boolean; message: string }

export async function writeAppSetting(
  admin: SupabaseClient,
  key: AppSettingKey,
  value: boolean,
  actor: string | null,
): Promise<WriteSettingResult> {
  const { error } = await admin.from("app_settings").upsert(
    { key, value, updated_at: new Date().toISOString(), updated_by: actor },
    { onConflict: "key" },
  )

  if (error) {
    const missing = error.code === "42P01"
    return {
      ok: false,
      missing,
      message: missing
        ? "Tabel app_settings belum ada. Jalankan supabase/sql/app_settings.sql di Supabase."
        : "Gagal menyimpan pengaturan.",
    }
  }
  return { ok: true }
}
