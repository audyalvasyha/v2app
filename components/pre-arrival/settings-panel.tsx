"use client"

import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, Settings } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { authHeaders, readApiError } from "@/lib/pre-arrival/client"
import {
  APP_SETTING_DEFAULTS,
  type AppSettingKey,
} from "@/lib/pre-arrival/settings"
import { cn } from "@/lib/utils"

export function SettingsPanel({ token }: { token: string }) {
  const [settings, setSettings] = useState<Record<AppSettingKey, boolean> | null>(null)
  const [ready, setReady] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const response = await fetch("/api/pre-arrival/settings", {
        headers: authHeaders(token),
        cache: "no-store",
      })
      const json = (await response.json().catch(() => null)) as {
        settings?: Record<AppSettingKey, boolean>
        ready?: boolean
      } | null
      if (!response.ok) {
        setError(await readApiError(response, "Gagal memuat pengaturan."))
        return
      }
      setSettings({ ...APP_SETTING_DEFAULTS, ...(json?.settings ?? {}) })
      setReady(json?.ready !== false)
    } catch {
      setError("Tidak bisa menghubungi server.")
    }
  }, [token])

  useEffect(() => {
    void load()
  }, [load])

  async function update(key: AppSettingKey, value: boolean) {
    if (!settings) return
    const previous = settings[key]
    setBusy(true)
    setError(null)
    setSettings({ ...settings, [key]: value })
    try {
      const response = await fetch("/api/pre-arrival/settings", {
        method: "PATCH",
        headers: authHeaders(token),
        body: JSON.stringify({ key, value }),
      })
      if (!response.ok) {
        setSettings({ ...settings, [key]: previous })
        setError(await readApiError(response, "Gagal menyimpan pengaturan."))
      }
    } catch {
      setSettings({ ...settings, [key]: previous })
      setError("Tidak bisa menghubungi server.")
    } finally {
      setBusy(false)
    }
  }

  if (!settings) {
    return (
      <div className="space-y-2">
        <Skeleton className="h-24 w-full rounded-xl" />
        {error && <p className="text-xs text-destructive">{error}</p>}
      </div>
    )
  }

  const carryOver = settings.driver_carry_over

  return (
    <Card>
      <CardContent className="space-y-3 pt-6">
        <div className="flex items-center gap-2">
          <Settings className="h-4 w-4 text-muted-foreground" />
          <h2 className="text-sm font-semibold">Layar driver</h2>
        </div>

        {!ready && (
          <p className="flex items-start gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-amber-700 dark:text-amber-400">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Tabel app_settings belum ada. Jalankan supabase/sql/app_settings.sql di Supabase,
            lalu muat ulang halaman ini.
          </p>
        )}

        <div className="flex items-start justify-between gap-3 rounded-lg border p-3">
          <div className="min-w-0">
            <p className="text-sm font-medium">Tombol sisa hari sebelumnya</p>
            <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
              Kalau aktif, PWA driver menampilkan tombol “Sisa hari sebelumnya” berisi toko yang
              belum selesai dari FO hari-hari sebelumnya. Kalau mati, driver hanya melihat tugas
              hari ini. Biarkan mati selama masa percobaan supaya hitungan toko tidak membengkak.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={carryOver}
            aria-label="Tampilkan sisa hari sebelumnya di PWA driver"
            disabled={busy || !ready}
            onClick={() => void update("driver_carry_over", !carryOver)}
            className={cn(
              "mt-0.5 inline-flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 transition-colors disabled:opacity-50",
              carryOver ? "justify-end bg-primary" : "justify-start bg-muted",
            )}
          >
            <span className="size-4 rounded-full bg-background shadow-sm" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] text-muted-foreground">
            Perubahan langsung dipakai saat driver membuka atau memuat ulang layarnya.
          </p>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="h-8 shrink-0 text-xs"
            onClick={() => void load()}
            disabled={busy}
          >
            Muat ulang
          </Button>
        </div>

        {error && <p className="text-xs text-destructive">{error}</p>}
      </CardContent>
    </Card>
  )
}
