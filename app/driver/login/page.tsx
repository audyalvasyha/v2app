"use client"

import { useState } from "react"
import Image from "next/image"
import { useRouter } from "next/navigation"
import { LogIn, ShieldCheck } from "lucide-react"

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
    <main className="flex min-h-[100dvh] items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm space-y-5 rounded-xl border border-border/70 bg-card p-6 shadow-sm"
      >
        <div className="flex items-center gap-3">
          <Image
            src="/icon.svg"
            alt="Logo Midaa"
            width={40}
            height={40}
            className="h-10 w-10 rounded-sm"
            priority
          />
          <div>
            <h1 className="text-base font-semibold leading-tight">Midaa Driver</h1>
            <p className="text-[11px] text-muted-foreground">Pre Arrival Alert (H-30)</p>
          </div>
        </div>

        <p className="flex items-start gap-2 text-[11px] leading-relaxed text-muted-foreground">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
          Masuk dengan nopol kendaraan dan PIN yang diberikan admin.
        </p>

        <div className="space-y-1.5">
          <Label htmlFor="nopol">Nopol</Label>
          <Input
            id="nopol"
            value={nopol}
            onChange={(event) => setNopol(event.target.value)}
            placeholder="B 9050 SXV"
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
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
            placeholder="••••••"
            required
          />
        </div>

        {error && (
          <p className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </p>
        )}

        <Button type="submit" className="w-full gap-1.5" disabled={loading}>
          <LogIn className="h-4 w-4" />
          {loading ? "Memeriksa…" : "Masuk"}
        </Button>

        <p className="text-[11px] leading-relaxed text-muted-foreground">
          Lupa PIN? Hubungi admin untuk reset ke PIN awal. Jangan bagikan PIN ke driver lain.
        </p>
      </form>
    </main>
  )
}
