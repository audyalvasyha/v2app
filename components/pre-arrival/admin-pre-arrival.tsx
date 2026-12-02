"use client"

import { useCallback, useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { LogOut, ShieldAlert } from "lucide-react"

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
  PreArrivalTaskRow,
  PreArrivalTaskSummary,
} from "@/lib/pre-arrival/types"
import { supabase } from "@/utils/supabase"
import { ImportPanel } from "@/components/pre-arrival/import-panel"
import { MonitorPanel } from "@/components/pre-arrival/monitor-panel"
import { DriversPanel } from "@/components/pre-arrival/drivers-panel"

type TabKey = "import" | "monitor" | "drivers"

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
  const router = useRouter()

  const [token, setToken] = useState<string | null>(null)
  const [email, setEmail] = useState<string | null>(null)
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null)
  const [tab, setTab] = useState<TabKey>("import")

  const [date, setDate] = useState(todayWib())
  const [tasks, setTasks] = useState<PreArrivalTaskRow[]>([])
  const [summary, setSummary] = useState<PreArrivalTaskSummary>(EMPTY_SUMMARY)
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
        .limit(1)
        .maybeSingle()

      if (!cancelled) setIsAdmin(roleForUser(userEmail, row?.role) === "admin")
    }

    void boot()
    return () => {
      cancelled = true
    }
  }, [])

  const loadTasks = useCallback(async () => {
    if (!token) return
    setLoadingTasks(true)
    setLoadError(null)
    try {
      const response = await fetch(`/api/pre-arrival/tasks?date=${encodeURIComponent(date)}`, {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      })
      const json = (await response.json().catch(() => null)) as {
        tasks?: PreArrivalTaskRow[]
        summary?: PreArrivalTaskSummary
      } | null
      if (!response.ok) {
        setLoadError(await readApiError(response, "Gagal memuat task Pre Arrival."))
        return
      }
      setTasks(json?.tasks ?? [])
      setSummary(json?.summary ?? EMPTY_SUMMARY)
    } catch {
      setLoadError("Tidak bisa menghubungi server.")
    } finally {
      setLoadingTasks(false)
    }
  }, [date, token])

  const loadDrivers = useCallback(async () => {
    if (!token) return
    setLoadingDrivers(true)
    try {
      const response = await fetch("/api/pre-arrival/drivers", {
        headers: { Authorization: `Bearer ${token}` },
        cache: "no-store",
      })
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
  }, [token])

  useEffect(() => {
    if (isAdmin && token) {
      void loadTasks()
      void loadDrivers()
    }
  }, [isAdmin, token, loadTasks, loadDrivers])

  async function handleLogout() {
    await supabase.auth.signOut()
    router.replace("/")
  }

  return (
    <div className="min-h-[100dvh] bg-background">
      <header className="border-b border-border/70 bg-card/40">
        <div className="mx-auto flex max-w-6xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
              Midaa · Outbound
            </p>
            <h1 className="text-lg font-semibold tracking-tight">Pre Arrival Alert (H-30)</h1>
            <p className="text-xs text-muted-foreground">
              Import daftar toko harian, pantau WhatsApp dan bukti driver.
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link href="/">Dashboard</Link>
            </Button>
            <Button variant="ghost" size="sm" className="gap-1.5" onClick={() => void handleLogout()}>
              <LogOut className="h-4 w-4" /> Keluar
            </Button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-5">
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
              <TabsList className="w-full sm:w-fit">
                <TabsTrigger value="import">Import CSV</TabsTrigger>
                <TabsTrigger value="monitor">Monitor</TabsTrigger>
                <TabsTrigger value="drivers">Driver</TabsTrigger>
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
            </Tabs>
          </div>
        ) : null}
      </main>
    </div>
  )
}
