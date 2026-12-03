"use client"

import { useState } from "react"
import Image from "next/image"
import { useRouter } from "next/navigation"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useDriverBase } from "@/components/pre-arrival/driver-base"
import { usePageTitle } from "@/hooks/use-page-title"

export default function DriverLoginPage() {
  usePageTitle("Masuk Driver")
  const router = useRouter()
  const base = useDriverBase()
  const [nopol, setNopol] = useState("")
  const [pin, setPin] = useState("")
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault()
    setLoading(true)
    setError(null)
    try {
      const response = await fetch("/api/driver/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ nopol, pin }),
      })
      const json = (await response.json().catch(() => null)) as { error?: string } | null
      if (!response.ok) {
        setError(json?.error ?? "Gagal masuk. Periksa nopol dan PIN.")
        return
      }
      router.replace(base || "/")
      router.refresh()
    } catch {
      setError("Tidak bisa menghubungi server. Coba lagi.")
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="flex min-h-[100dvh] items-center justify-center bg-background px-4 py-8">
      <div className="w-full max-w-[360px]">
        <div className="mb-5 flex items-center gap-3">
          <Image
            src="/icon.svg"
            alt="Logo Midaa"
            width={36}
            height={36}
            className="h-9 w-9"
            priority
          />
          <div>
            <h1 className="text-base font-semibold leading-tight">Midaa Driver</h1>
            <p className="text-xs text-muted-foreground">Pre-arrival toko H-30</p>
          </div>
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-lg border bg-card p-5"
        >
          <div className="space-y-1.5">
            <Label htmlFor="nopol">Nomor polisi</Label>
            <Input
              id="nopol"
              value={nopol}
              onChange={(event) => setNopol(event.target.value)}
              placeholder="B 9050 SXV"
              autoCapitalize="characters"
              autoCorrect="off"
              spellCheck={false}
              autoComplete="off"
              required
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="pin">PIN</Label>
            <Input
              id="pin"
              type="password"
              inputMode="numeric"
              autoComplete="current-password"
              value={pin}
              onChange={(event) => setPin(event.target.value)}
              placeholder="Masukkan PIN"
              required
            />
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs leading-relaxed text-destructive"
            >
              {error}
            </p>
          )}

          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? "Memeriksa…" : "Masuk"}
          </Button>
        </form>

        <p className="mt-4 text-center text-[11px] leading-relaxed text-muted-foreground">
          Lupa PIN? Hubungi admin untuk reset.
          <br />
          Satu kendaraan untuk satu akun driver.
        </p>
      </div>
    </main>
  )
}
