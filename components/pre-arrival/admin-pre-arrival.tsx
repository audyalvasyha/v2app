"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { FileSpreadsheet, ListChecks, Settings, ShieldAlert, Users } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Skeleton } from "@/components/ui/skeleton"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { usePageTitle } from "@/hooks/use-page-title"
import { roleForUser } from "@/lib/roles"
import { readApiError } from "@/lib/pre-arrival/client"
import { todayWib } from "@/lib/pre-arrival/format"
import type {
  DriverProfile,
  PreArrivalFleetEvent,
  PreArrivalTaskRow,
  PreArrivalTaskSummary,
} from "@/lib/pre-arrival/types"
import { supabase } from "@/utils/supabase"
import { ImportPanel } from "@/components/pre-arrival/import-panel"
import { MonitorPanel } from "@/components/pre-arrival/monitor-panel"
import { DriversPanel } from "@/components/pre-arrival/drivers-panel"
import { SettingsPanel } from "@/components/pre-arrival/settings-panel"

type TabKey = "import" | "monitor" | "drivers" | "settings"

const EMPTY_SUMMARY: PreArrivalTaskSummary = {
  total: 0,
  belum: 0,
  wa_dibuka: 0,
  terkirim: 0,
  selesai: 0,
  gagal: 0,
  perlu_verifikasi: 0,
}

export function PreArrivalAdmin() {
  usePageTitle("Pre Arrival")

  const [token, setToken] = useState<string | null>(null)
  const [email, setEmail] = useState<string | null>(null)
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null)
  const [tab, setTab] = useState<TabKey>("import")

  const [date, setDate] = useState(todayWib())
  const [tasks, setTasks] = useState<PreArrivalTaskRow[]>([])
  const [summary, setSummary] = useState<PreArrivalTaskSummary>(EMPTY_SUMMARY)
  const [fleet, setFleet] = useState<PreArrivalFleetEvent[]>([])
  const [drivers, setDrivers] = useState<DriverProfile[]>([])
  const [loadingTasks, setLoadingTasks] = useState(false)
  const [loadingDrivers, setLoadingDrivers] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    async function boot() {
      const { data } = await supabase.auth.getSession()
      const session = data.session
      if (!session) {
        if (!cancelled) setIsAdmin(false)
        return
      }
      if (!cancelled) setToken(session.access_token)

      const userEmail = session.user.email?.trim().toLowerCase() ?? ""
      if (!cancelled) setEmail(userEmail)

      const { data: row } = await supabase
        .from("app_users")
        .select("role")
        .eq("email", userEmail)
        .maybeSingle()

      if (!cancelled) setIsAdmin(roleForUser(userEmail, row?.role) === "admin")
    }

    void boot()
    return () => {
      cancelled = true
    }
  }, [])

  // Token bisa kedaluwarsa saat tab lama terbuka: sekali 401, refresh
  // sesi lalu coba ulang satu kali sebelum menampilkan error.
  const fetchWithRefresh = useCallback(
    async (url: string, init: RequestInit, currentToken: string) => {
      let activeToken = currentToken
      let response = await fetch(url, {
        ...init,
        headers: { ...(init.headers ?? {}), Authorization: `Bearer ${activeToken}` },
        cache: "no-store",
      })
      if (response.status === 401) {
        const { data } = await supabase.auth.refreshSession()
        const next = data.session?.access_token
        if (next) {
          setToken(next)
          activeToken = next
          response = await fetch(url, {
            ...init,
            headers: { ...(init.headers ?? {}), Authorization: `Bearer ${activeToken}` },
            cache: "no-store",
          })
        }
      }
      return response
    },
    [],
  )

  const loadTasks = useCallback(async () => {
    if (!token) return
    setLoadingTasks(true)
    setLoadError(null)
    try {
      const response = await fetchWithRefresh(
        `/api/pre-arrival/tasks?date=${encodeURIComponent(date)}`,
        {},
        token,
      )
      const json = (await response.json().catch(() => null)) as {
        tasks?: PreArrivalTaskRow[]
        summary?: PreArrivalTaskSummary
        fleet?: PreArrivalFleetEvent[]
      } | null
      if (!response.ok) {
        setLoadError(await readApiError(response, "Gagal memuat task Pre Arrival."))
        return
      }
      setTasks(json?.tasks ?? [])
      setSummary(json?.summary ?? EMPTY_SUMMARY)
      setFleet(json?.fleet ?? [])
    } catch {
      setLoadError("Tidak bisa menghubungi server.")
    } finally {
      setLoadingTasks(false)
    }
  }, [date, token, fetchWithRefresh])

  const loadDrivers = useCallback(async () => {
    if (!token) return
    setLoadingDrivers(true)
    try {
      const response = await fetchWithRefresh("/api/pre-arrival/drivers", {}, token)
      if (!response.ok) {
        setLoadError(await readApiError(response, "Gagal memuat driver."))
        return
      }
      const json = (await response.json()) as { drivers?: DriverProfile[] }
      setDrivers(json.drivers ?? [])
    } catch {
      setLoadError("Tidak bisa menghubungi server.")
    } finally {
      setLoadingDrivers(false)
    }
  }, [token, fetchWithRefresh])

  useEffect(() => {
    if (isAdmin && token) {
      void loadTasks()
      void loadDrivers()
    }
  }, [isAdmin, token, loadTasks, loadDrivers])

  return (
    <div>
        {isAdmin === null ? (
          <div className="space-y-3">
            <Skeleton className="h-10 w-64" />
            <Skeleton className="h-72 w-full rounded-xl" />
          </div>
        ) : !isAdmin ? (
          <Card className="mx-auto max-w-lg">
            <CardContent className="space-y-3 pt-6 text-center">
              <ShieldAlert className="mx-auto h-8 w-8 text-amber-500" />
              <h2 className="text-sm font-semibold">Akses admin diperlukan</h2>
              <p className="text-xs leading-relaxed text-muted-foreground">
                Halaman Pre Arrival hanya untuk admin. Akun yang sedang masuk:{" "}
                <span className="font-medium text-foreground">{email || "tidak diketahui"}</span>.
              </p>
              <Button variant="outline" size="sm" asChild>
                <Link href="/">Kembali ke dashboard</Link>
              </Button>
            </CardContent>
          </Card>
        ) : token ? (
          <div className="space-y-4">
            {loadError && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
                <span>{loadError}</span>
                <Button type="button" size="sm" variant="outline" onClick={() => void loadTasks()}>
                  Coba lagi
                </Button>
              </div>
            )}

            <Tabs value={tab} onValueChange={(value) => setTab(value as TabKey)}>
              <TabsList className="h-9 w-full sm:w-fit">
                <TabsTrigger value="import" className="gap-1.5 px-3 text-xs sm:text-sm">
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Import CSV
                </TabsTrigger>
                <TabsTrigger value="monitor" className="gap-1.5 px-3 text-xs sm:text-sm">
                  <ListChecks className="h-3.5 w-3.5" /> Monitor
                </TabsTrigger>
                <TabsTrigger value="drivers" className="gap-1.5 px-3 text-xs sm:text-sm">
                  <Users className="h-3.5 w-3.5" /> Driver
                </TabsTrigger>
                <TabsTrigger value="settings" className="gap-1.5 px-3 text-xs sm:text-sm">
                  <Settings className="h-3.5 w-3.5" /> Pengaturan
                </TabsTrigger>
              </TabsList>

              <TabsContent value="import" className="mt-3">
                <ImportPanel
                  token={token}
                  onImported={() => {
                    void loadTasks()
                    void loadDrivers()
                  }}
                />
              </TabsContent>

              <TabsContent value="monitor" className="mt-3">
                <MonitorPanel
                  token={token}
                  date={date}
                  onDateChange={setDate}
                  tasks={tasks}
                  summary={summary}
                  fleet={fleet}
                  loading={loadingTasks}
                  error={loadError}
                  onRefresh={() => void loadTasks()}
                />
              </TabsContent>

              <TabsContent value="drivers" className="mt-3">
                <DriversPanel
                  token={token}
                  drivers={drivers}
                  loading={loadingDrivers}
                  onRefresh={() => void loadDrivers()}
                />
              </TabsContent>

              <TabsContent value="settings" className="mt-3">
                <SettingsPanel token={token} />
              </TabsContent>
            </Tabs>
          </div>
        ) : null}
    </div>
  )
}
