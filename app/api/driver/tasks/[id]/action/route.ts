import { randomUUID } from "node:crypto"
import { NextResponse } from "next/server"

import { getSupabaseAdmin } from "@/utils/supabase-admin"
import { isMissingPreArrivalTable } from "@/lib/pre-arrival/db"
import { getDriverSession, isSameOrigin } from "@/lib/pre-arrival/driver-auth"
import { isFailureReason } from "@/lib/pre-arrival/types"
import {
  PROOF_MAX_BYTES,
  getR2Config,
  headProof,
  isProofContentType,
  isSafeProofKey,
  presignProofUpload,
  proofExtension,
  proofKeyPrefix,
} from "@/lib/pre-arrival/r2"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

interface RouteContext {
  params: Promise<{ id: string }>
}

export async function POST(request: Request, { params }: RouteContext) {
  if (!isSameOrigin(request)) {
    return NextResponse.json({ error: "Origin tidak dikenal." }, { status: 403 })
  }

  const driver = await getDriverSession()
  if (!driver) {
    return NextResponse.json({ error: "Sesi driver berakhir. Silakan masuk ulang." }, { status: 401 })
  }

  const admin = getSupabaseAdmin()
  if (!admin) {
    return NextResponse.json({ error: "SUPABASE_SERVICE_ROLE_KEY belum diset." }, { status: 500 })
  }

  const { id } = await params
  if (typeof id !== "string" || id.length === 0 || id.length > 100) {
    return NextResponse.json({ error: "Tugas tidak ditemukan." }, { status: 404 })
  }
  const { data: task, error } = await admin
    .from("pre_arrival_tasks")
    .select("*")
    .eq("id", id)
    .eq("driver_id", driver.id)
    .maybeSingle()

  if (error) {
    const missing = isMissingPreArrivalTable(error)
    return NextResponse.json(
      {
        error: missing
          ? "Tabel Pre Arrival belum ada. Jalankan supabase/sql/pre_arrival.sql."
          : "Gagal memuat tugas.",
      },
      { status: missing ? 503 : 500 },
    )
  }
  if (!task) {
    return NextResponse.json({ error: "Tugas tidak ditemukan." }, { status: 404 })
  }
  if (task.name_status !== "ok" || task.status === "dibatalkan") {
    return NextResponse.json({ error: "Tugas ini belum bisa dibuka." }, { status: 404 })
  }

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: "Body harus JSON." }, { status: 400 })
  }

  const action = String(body.action ?? "")
  const now = new Date().toISOString()

  async function updateTask(values: Record<string, unknown>) {
    const { data, error: updateError } = await admin!
      .from("pre_arrival_tasks")
      .update({ ...values, updated_at: now })
      .eq("id", task!.id)
      .eq("driver_id", driver!.id)
      .select("status,wa_opened_at,proof_path,proof_uploaded_at,completed_at,failure_reason")
      .maybeSingle()
    if (updateError) {
      // Kode asli (mis. 42703 = kolom belum ada) perlu sampai ke pemanggil.
      const wrapped = new Error(updateError.message) as Error & { code?: string }
      wrapped.code = updateError.code
      throw wrapped
    }
    return data
  }

  try {
    if (action === "wa-opened") {
      if (task.status === "belum") {
        await updateTask({ status: "wa_dibuka", wa_opened_at: now })
        return NextResponse.json({ ok: true, status: "wa_dibuka" })
      }
      return NextResponse.json({ ok: true, status: task.status })
    }

    if (action === "proof-url") {
      if (!["wa_dibuka", "terkirim"].includes(task.status)) {
        return NextResponse.json(
          { error: "Buka WhatsApp dulu sebelum upload bukti." },
          { status: 409 },
        )
      }
      if (!getR2Config()) {
        return NextResponse.json(
          {
            error:
              "R2 belum dikonfigurasi. Isi R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, dan R2_BUCKET_NAME.",
          },
          { status: 503 },
        )
      }

      const contentType = body.contentType
      const size = Number(body.size)
      if (!isProofContentType(contentType)) {
        return NextResponse.json(
          { error: "Bukti harus berupa JPG, PNG, atau WebP." },
          { status: 400 },
        )
      }
      if (!Number.isInteger(size) || size <= 0 || size > PROOF_MAX_BYTES) {
        return NextResponse.json({ error: "Ukuran bukti maksimal 5 MB." }, { status: 400 })
      }

      const key = `${proofKeyPrefix(task.tanggal, driver.id, task.id)}${randomUUID()}.${proofExtension(contentType)}`
      const uploadUrl = await presignProofUpload({ key, contentType, size })
      return NextResponse.json({
        ok: true,
        uploadUrl,
        path: key,
        headers: { "Content-Type": contentType },
      })
    }

    if (action === "proof-confirm") {
      if (!["wa_dibuka", "terkirim"].includes(task.status)) {
        return NextResponse.json(
          { error: "Buka WhatsApp dulu sebelum upload bukti." },
          { status: 409 },
        )
      }
      if (!getR2Config()) {
        return NextResponse.json({ error: "R2 belum dikonfigurasi." }, { status: 503 })
      }

      const path = body.path
      if (!isSafeProofKey(path)) {
        return NextResponse.json({ error: "Path bukti tidak valid." }, { status: 400 })
      }
      const expectedPrefix = proofKeyPrefix(task.tanggal, driver.id, task.id)
      if (!path.startsWith(expectedPrefix)) {
        return NextResponse.json({ error: "Bukti bukan milik tugas ini." }, { status: 403 })
      }

      const head = await headProof(path)
      if (!head) {
        return NextResponse.json(
          { error: "File bukti tidak ditemukan di R2. Upload ulang." },
          { status: 502 },
        )
      }
      if (
        head.contentLength <= 0 ||
        head.contentLength > PROOF_MAX_BYTES ||
        !isProofContentType(head.contentType)
      ) {
        return NextResponse.json({ error: "File bukti tidak valid." }, { status: 400 })
      }

      await updateTask({
        proof_path: path,
        proof_uploaded_at: now,
        status: "terkirim",
      })
      return NextResponse.json({ ok: true, status: "terkirim" })
    }

    if (action === "complete") {
      // SKR sebagian: barang diterima, tetapi ada karton yang diretur.
      // Status utama tetap 'selesai' supaya toko dihitung terantar.
      const skrPartial = body.skrPartial === true
      const skrNote =
        typeof body.skrNote === "string" ? body.skrNote.trim().slice(0, 500) : ""
      if (skrPartial && skrNote.length < 3) {
        return NextResponse.json(
          { error: "Isi catatan SKR: jumlah karton atau barang yang diretur." },
          { status: 400 },
        )
      }
      if (task.status === "selesai") {
        return NextResponse.json({ ok: true, status: "selesai" })
      }
      if (task.status !== "terkirim" || !task.proof_path) {
        return NextResponse.json(
          { error: "Upload bukti screenshot dulu sebelum menandai selesai." },
          { status: 409 },
        )
      }
      await updateTask({
        status: "selesai",
        completed_at: now,
        skr_partial: skrPartial,
        skr_note: skrPartial ? skrNote : null,
      })
      return NextResponse.json({ ok: true, status: "selesai", skr_partial: skrPartial })
    }

    if (action === "fail") {
      if (task.status === "selesai") {
        return NextResponse.json(
          { error: "Tugas sudah selesai; hubungi admin untuk koreksi." },
          { status: 409 },
        )
      }
      const reason = body.reason
      if (!isFailureReason(reason)) {
        return NextResponse.json({ error: "Alasan gagal tidak valid." }, { status: 400 })
      }
      const note =
        typeof body.note === "string" ? body.note.trim().slice(0, 500) || null : null
      await updateTask({
        status: "gagal",
        failure_reason: reason,
        failure_note: note,
        completed_at: now,
      })
      return NextResponse.json({ ok: true, status: "gagal" })
    }

    return NextResponse.json({ error: "Aksi tidak dikenal." }, { status: 400 })
  } catch (error) {
    const code = (error as { code?: string } | null)?.code
    console.error("[pre-arrival/driver-action] gagal:", error)
    return NextResponse.json(
      {
        error:
          code === "42703"
            ? "Kolom SKR belum ada. Jalankan ulang supabase/sql/pre_arrival.sql."
            : "Gagal menyimpan perubahan. Coba lagi.",
      },
      { status: code === "42703" ? 503 : 500 },
    )
  }
}
