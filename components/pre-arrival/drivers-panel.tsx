"use client"

import { useState } from "react"
import { KeyRound, Plus, RefreshCw, ShieldCheck, ShieldOff } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { authHeaders, readApiError } from "@/lib/pre-arrival/client"
import type { DriverProfile } from "@/lib/pre-arrival/types"

interface DriversPanelProps {
  token: string
  drivers: DriverProfile[]
  loading: boolean
  onRefresh: () => void
}

export function DriversPanel({ token, drivers, loading, onRefresh }: DriversPanelProps) {
  const [nopol, setNopol] = useState("")
  const [nama, setNama] = useState("")
  const [adding, setAdding] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function createDriver(event: React.FormEvent) {
    event.preventDefault()
    setAdding(true)
    setError(null)
    try {
      const response = await fetch("/api/pre-arrival/drivers", {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({ nopol, nama }),
      })
      if (!response.ok) {
        setError(await readApiError(response, "Gagal membuat driver."))
        return
      }
      toast.success("Driver dibuat. PIN awal 123.")
      setNopol("")
      setNama("")
      onRefresh()
    } catch {
      setError("Tidak bisa menghubungi server.")
    } finally {
      setAdding(false)
    }
  }

  async function updateDriver(
    driver: DriverProfile,
    payload: Record<string, unknown>,
    message: string,
  ) {
    setBusyId(driver.id)
    try {
      const response = await fetch("/api/pre-arrival/drivers", {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({ id: driver.id, ...payload }),
      })
      if (!response.ok) {
        toast.error(await readApiError(response, "Gagal memperbarui driver."))
        return
      }
      toast.success(message)
      onRefresh()
    } finally {
      setBusyId(null)
    }
  }

  function resetPin(driver: DriverProfile) {
    if (!window.confirm(`Reset PIN ${driver.nopol} ke 123?`)) return
    void updateDriver(driver, { resetPin: true }, "PIN direset ke 123.")
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Tambah driver</CardTitle>
          <CardDescription className="text-xs">
            Nopol adalah username driver dan fixed per kendaraan. PIN awal 123; minta driver
            menggantinya lewat admin sebelum dipakai luas.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={createDriver} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <Input
              value={nopol}
              onChange={(event) => setNopol(event.target.value)}
              placeholder="Nopol (B 9050 SXV)"
              required
              autoCapitalize="characters"
            />
            <Input
              value={nama}
              onChange={(event) => setNama(event.target.value)}
              placeholder="Nama driver"
              required
            />
            <Button type="submit" className="gap-1.5" disabled={adding}>
              <Plus className="h-4 w-4" /> Tambah
            </Button>
          </form>
          {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
        </CardContent>
      </Card>

      <div className="flex items-center justify-between">
        <p className="text-xs text-muted-foreground">{drivers.length} driver terdaftar</p>
        <Button type="button" size="sm" variant="outline" className="gap-1.5" onClick={onRefresh}>
          <RefreshCw className="h-4 w-4" /> Muat ulang
        </Button>
      </div>

      {loading ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : drivers.length === 0 ? (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            Belum ada driver. Tambah manual atau import CSV (driver baru otomatis dibuat).
          </CardContent>
        </Card>
      ) : (
        <Card className="overflow-hidden p-0">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Nopol</TableHead>
                  <TableHead>Nama</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Aksi</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {drivers.map((driver) => (
                  <TableRow key={driver.id}>
                    <TableCell className="font-mono text-xs font-medium">{driver.nopol}</TableCell>
                    <TableCell className="text-xs">{driver.nama}</TableCell>
                    <TableCell>
                      <Badge variant={driver.active ? "success" : "secondary"}>
                        {driver.active ? "Aktif" : "Nonaktif"}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap gap-1">
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="gap-1"
                          disabled={busyId === driver.id}
                          onClick={() => resetPin(driver)}
                        >
                          <KeyRound className="h-3.5 w-3.5" /> Reset PIN
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="gap-1"
                          disabled={busyId === driver.id}
                          onClick={() =>
                            void updateDriver(
                              driver,
                              { active: !driver.active },
                              driver.active ? "Driver dinonaktifkan." : "Driver diaktifkan.",
                            )
                          }
                        >
                          {driver.active ? (
                            <>
                              <ShieldOff className="h-3.5 w-3.5" /> Nonaktifkan
                            </>
                          ) : (
                            <>
                              <ShieldCheck className="h-3.5 w-3.5" /> Aktifkan
                            </>
                          )}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Card>
      )}
    </div>
  )
}
