"use client"

import { useState } from "react"
import { FileSpreadsheet, Loader2, Upload } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { authHeaders, readApiError } from "@/lib/pre-arrival/client"
import { PRE_ARRIVAL_CSV_TEMPLATE, parsePreArrivalCsv, type PreArrivalCsvResult } from "@/lib/pre-arrival/csv"
import type { ImportPreviewResponse, ImportResultResponse } from "@/lib/pre-arrival/types"

interface ImportPanelProps {
  token: string
  onImported: () => void
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border bg-card px-3 py-2">
      <p className="text-base font-semibold tabular-nums">{value}</p>
      <p className="text-[10px] text-muted-foreground">{label}</p>
    </div>
  )
}

export function ImportPanel({ token, onImported }: ImportPanelProps) {
  const [fileInputKey, setFileInputKey] = useState(0)
  const [fileName, setFileName] = useState<string | null>(null)
  const [parsed, setParsed] = useState<PreArrivalCsvResult | null>(null)
  const [preview, setPreview] = useState<ImportPreviewResponse | null>(null)
  const [result, setResult] = useState<ImportResultResponse | null>(null)
  const [busy, setBusy] = useState<"validate" | "import" | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function handleFile(file: File | undefined) {
    if (!file) return
    if (!/\.(csv|txt|tsv)$/i.test(file.name)) {
      setError("Pilih file CSV (boleh hasil ekspor Excel).")
      return
    }
    // CSV 5000 baris ~ <1MB; tolak file raksasa sebelum dibaca ke memori.
    if (file.size > 5 * 1024 * 1024) {
      setError("File terlalu besar (maks 5 MB).")
      return
    }

    setFileName(file.name)
    setPreview(null)
    setResult(null)
    setError(null)

    try {
      const text = await file.text()
      const nextParsed = parsePreArrivalCsv(text)
      setParsed(nextParsed)
      if (nextParsed.tasks.length === 0) {
        setError(nextParsed.errors[0]?.message ?? "Tidak ada baris valid di file ini.")
      }
    } catch {
      setParsed(null)
      setError("File tidak bisa dibaca.")
    }
  }

  async function validate() {
    if (!parsed || parsed.tasks.length === 0) return
    setBusy("validate")
    setError(null)
    setPreview(null)
    setResult(null)
    try {
      const response = await fetch("/api/pre-arrival/import", {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({ tasks: parsed.tasks, dryRun: true }),
      })
      if (!response.ok) {
        setError(await readApiError(response, "Gagal validasi ke master."))
        return
      }
      setPreview((await response.json()) as ImportPreviewResponse)
    } catch {
      setError("Tidak bisa menghubungi server.")
    } finally {
      setBusy(null)
    }
  }

  async function importNow() {
    if (!parsed || !preview || preview.summary.valid === 0) return
    setBusy("import")
    setError(null)
    try {
      const response = await fetch("/api/pre-arrival/import", {
        method: "POST",
        headers: authHeaders(token),
        body: JSON.stringify({ tasks: parsed.tasks, dryRun: false }),
      })
      if (!response.ok) {
        setError(await readApiError(response, "Gagal import."))
        return
      }
      const json = (await response.json()) as ImportResultResponse
      setResult(json)
      setPreview(null)
      setParsed(null)
      setFileName(null)
      setFileInputKey((key) => key + 1)
      toast.success(
        `Import selesai: ${json.upserted} task, ${json.drivers_created} driver baru.`,
      )
      onImported()
    } catch {
      setError("Tidak bisa menghubungi server.")
    } finally {
      setBusy(null)
    }
  }

  const templateHref = `data:text/csv;charset=utf-8,${encodeURIComponent(PRE_ARRIVAL_CSV_TEMPLATE)}`

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm">
            <FileSpreadsheet className="h-4 w-4" /> 1. Pilih CSV harian
          </CardTitle>
          <CardDescription className="text-xs">
            Satu baris per toko/DO. Kolom wajib: tanggal, nopol, freight_order, customer_id,
            customer_name. No. delivery boleh digabung dengan koma.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Input
              key={fileInputKey}
              type="file"
              accept=".csv,.txt,.tsv,text/csv"
              onChange={(event) => void handleFile(event.target.files?.[0])}
              disabled={busy !== null}
              className="max-w-sm"
            />
            <Button variant="outline" size="sm" asChild>
              <a href={templateHref} download="template-pre-arrival.csv">
                Unduh template
              </a>
            </Button>
          </div>

          {fileName && (
            <p className="text-xs text-muted-foreground">
              File: <span className="font-medium text-foreground">{fileName}</span>
              {parsed ? ` · ${parsed.rowCount} baris · ${parsed.tasks.length} task unik` : ""}
            </p>
          )}

          {parsed && parsed.headerMap.length > 0 && (
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Kolom terbaca: {parsed.headerMap.map((item) => `${item.csvHeader} → ${item.field}`).join(" · ")}
            </p>
          )}
          {parsed && parsed.unknownHeaders.length > 0 && (
            <p className="text-[11px] text-muted-foreground">
              Diabaikan: {parsed.unknownHeaders.join(", ")}
            </p>
          )}
          {parsed && parsed.errors.length > 0 && (
            <ul className="space-y-1 rounded-md border border-amber-500/30 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-700 dark:text-amber-400">
              {parsed.errors.slice(0, 6).map((item, index) => (
                <li key={`${item.rowNumber}-${index}`}>
                  Baris {item.rowNumber}: {item.message}
                </li>
              ))}
              {parsed.errors.length > 6 && (
                <li>… dan {parsed.errors.length - 6} error lain.</li>
              )}
            </ul>
          )}

          <Button
            type="button"
            onClick={() => void validate()}
            disabled={!parsed || parsed.tasks.length === 0 || busy !== null}
            className="gap-2"
          >
            {busy === "validate" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Upload className="h-4 w-4" />
            )}
            Validasi ke master
          </Button>

          {error && (
            <p className="rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-destructive">
              {error}
            </p>
          )}
        </CardContent>
      </Card>

      {preview && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">2. Hasil validasi</CardTitle>
            <CardDescription className="text-xs">
              Nama toko di CSV dicocokkan ke customers_new. Nama beda tetap diimpor, tetapi tidak
              muncul di HP driver sampai admin klik “Gunakan master” di Monitor.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <Stat label="Task valid" value={preview.summary.valid} />
              <Stat label="Nama beda" value={preview.summary.needs_review} />
              <Stat label="Telp invalid" value={preview.summary.invalid_phone} />
              <Stat label="Customer hilang" value={preview.summary.missing_customers} />
              <Stat label="Driver baru" value={preview.summary.new_drivers.length} />
            </div>

            {preview.summary.new_drivers.length > 0 && (
              <p className="rounded-md border border-sky-500/30 bg-sky-500/5 px-3 py-2 text-[11px] text-sky-700 dark:text-sky-300">
                Driver baru dibuat otomatis dengan PIN awal 123:{" "}
                {preview.summary.new_drivers.slice(0, 8).join(", ")}
                {preview.summary.new_drivers.length > 8
                  ? ` +${preview.summary.new_drivers.length - 8} lagi`
                  : ""}
              </p>
            )}

            {preview.summary.errors.length > 0 && (
              <ul className="space-y-1 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-[11px] text-destructive">
                {preview.summary.errors.slice(0, 8).map((item, index) => (
                  <li key={`${item.row}-${index}`}>
                    {item.row}: {item.message}
                  </li>
                ))}
                {preview.summary.errors.length > 8 && (
                  <li>… dan {preview.summary.errors.length - 8} error lain.</li>
                )}
              </ul>
            )}

            <div className="overflow-x-auto rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Nopol</TableHead>
                    <TableHead>Toko CSV</TableHead>
                    <TableHead>Master</TableHead>
                    <TableHead>Nama</TableHead>
                    <TableHead>Telp</TableHead>
                    <TableHead>Driver</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {preview.rows.slice(0, 15).map((row) => (
                    <TableRow key={row.key}>
                      <TableCell className="font-mono text-xs">{row.nopol}</TableCell>
                      <TableCell className="text-xs">
                        {row.customer_name}
                        <span className="block text-[10px] text-muted-foreground">
                          FO {row.freight_order} · ID {row.customer_id}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs">{row.customer_name_master ?? "—"}</TableCell>
                      <TableCell>
                        {row.error ? (
                          <Badge variant="destructive">Error</Badge>
                        ) : row.name_status === "ok" ? (
                          <Badge variant="success">Cocok</Badge>
                        ) : (
                          <Badge variant="warning">Beda</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">
                        {row.phone_masked ?? "—"}
                        {row.phone_status === "invalid" && (
                          <Badge variant="destructive" className="ml-1">
                            Invalid
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-xs">
                        {row.driver_exists ? "Ada" : "Baru"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            {preview.rows.length > 15 && (
              <p className="text-[11px] text-muted-foreground">
                Menampilkan 15 dari {preview.rows.length} baris.
              </p>
            )}

            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                onClick={() => void importNow()}
                disabled={preview.summary.valid === 0 || busy !== null}
                className="gap-2"
              >
                {busy === "import" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Upload className="h-4 w-4" />
                )}
                Import {preview.summary.valid} task
              </Button>
              <p className="text-[11px] text-muted-foreground">
                Re-import tidak mereset task yang sudah terkirim/selesai.
              </p>
            </div>
          </CardContent>
        </Card>
      )}

      {result && (
        <Card className="border-emerald-500/30 bg-emerald-500/5">
          <CardContent className="space-y-1 pt-6">
            <p className="text-sm font-semibold">Import selesai</p>
            <p className="text-xs text-muted-foreground">
              {result.upserted} task disimpan, {result.skipped} dilewati (sudah ada),{" "}
              {result.drivers_created} driver baru. Nama beda: {result.summary.needs_review}.
            </p>
            <p className="text-[11px] text-muted-foreground">
              Buka tab Monitor untuk memverifikasi nama dan memantau bukti driver.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  )
}
