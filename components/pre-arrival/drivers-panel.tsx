"use client"

import { useState } from "react"
import { KeyRound, Pencil, Plus, RefreshCw, ShieldCheck, ShieldOff, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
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
import { normalizePlate } from "@/lib/pre-arrival/format"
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

  const [editing, setEditing] = useState<DriverProfile | null>(null)
  const [editNopol, setEditNopol] = useState("")
  const [editNama, setEditNama] = useState("")
  const [saving, setSaving] = useState(false)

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
  ): Promise<boolean> {
    setBusyId(driver.id)
    try {
      const response = await fetch("/api/pre-arrival/drivers", {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({ id: driver.id, ...payload }),
      })
      if (!response.ok) {
        toast.error(await readApiError(response, "Gagal memperbarui driver."))
        return false
      }
      toast.success(message)
      onRefresh()
      return true
    } catch {
      toast.error("Tidak bisa menghubungi server.")
      return false
    } finally {
      setBusyId(null)
    }
  }

  function resetPin(driver: DriverProfile) {
    if (!window.confirm(`Reset PIN ${driver.nopol} ke 123?`)) return
    void updateDriver(driver, { resetPin: true }, "PIN direset ke 123.")
  }

  function openEdit(driver: DriverProfile) {
    setEditing(driver)
    setEditNopol(driver.nopol)
    setEditNama(driver.nama)
  }

  async function saveEdit(event: React.FormEvent) {
    event.preventDefault()
    if (!editing) return

    const nextNopol = normalizePlate(editNopol)
    const nextNama = editNama.trim()
    if (!nextNopol || !nextNama) {
      toast.error("Nopol dan nama wajib diisi.")
      return
    }
    if (nextNopol === editing.nopol && nextNama === editing.nama) {
      setEditing(null)
      return
    }

    setSaving(true)
    const ok = await updateDriver(
      editing,
      { nopol: nextNopol, nama: nextNama },
      "Data driver diperbarui.",
    )
    setSaving(false)
    if (ok) setEditing(null)
  }

  async function deleteDriver(driver: DriverProfile) {
    const confirmed = window.confirm(
      `Hapus driver ${driver.nopol} (${driver.nama})?\n\n` +
        "Riwayat tugas tetap tersimpan dengan nopol dan nama. Sesi login driver ikut dihapus. " +
        "Tindakan ini tidak bisa dibatalkan.",
    )
    if (!confirmed) return

    setBusyId(driver.id)
    try {
      const response = await fetch(
        `/api/pre-arrival/drivers?id=${encodeURIComponent(driver.id)}`,
        { method: "DELETE", headers: authHeaders(token) },
      )
      if (!response.ok) {
        toast.error(await readApiError(response, "Gagal menghapus driver."))
        return
      }
      toast.success(`Driver ${driver.nopol} dihapus.`)
      onRefresh()
    } catch {
      toast.error("Tidak bisa menghubungi server.")
    } finally {
      setBusyId(null)
    }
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
                          onClick={() => openEdit(driver)}
                        >
                          <Pencil className="h-3.5 w-3.5" /> Edit
                        </Button>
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
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="gap-1 text-destructive hover:text-destructive"
                          disabled={busyId === driver.id}
                          onClick={() => void deleteDriver(driver)}
                        >
                          <Trash2 className="h-3.5 w-3.5" /> Hapus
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

      <Dialog
        open={editing !== null}
        onOpenChange={(open) => {
          if (!open && !saving) setEditing(null)
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="text-base">Edit driver</DialogTitle>
            <DialogDescription className="text-xs">
              Nopol dipakai driver untuk login, jadi perubahan langsung berlaku. Nama hanya label
              di dashboard.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={saveEdit} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="edit-driver-nopol" className="text-xs">
                Nopol
              </Label>
              <Input
                id="edit-driver-nopol"
                value={editNopol}
                onChange={(event) => setEditNopol(event.target.value)}
                placeholder="B 9050 SXV"
                required
                autoCapitalize="characters"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="edit-driver-nama" className="text-xs">
                Nama driver
              </Label>
              <Input
                id="edit-driver-nama"
                value={editNama}
                onChange={(event) => setEditNama(event.target.value)}
                placeholder="Nama driver"
                required
              />
            </div>
            <DialogFooter>
              <DialogClose asChild>
                <Button type="button" variant="outline" disabled={saving}>
                  Batal
                </Button>
              </DialogClose>
              <Button type="submit" disabled={saving}>
                {saving ? "Menyimpan…" : "Simpan"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
