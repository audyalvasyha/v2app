import { NextResponse } from "next/server"

import {
  isMissingPreArrivalTable,
  requirePreArrivalAdmin,
} from "@/lib/pre-arrival/admin-auth"
import { getR2Config, presignProofView } from "@/lib/pre-arrival/r2"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

interface RouteContext {
  params: Promise<{ id: string }>
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const REOPENABLE_STATUSES: readonly string[] = ["selesai", "gagal", "dibatalkan"]

/** Riwayat koreksi status (audit) untuk satu task. */
export async function GET(request: Request, { params }: RouteContext) {
  const auth = await requirePreArrivalAdmin(request)
  if (!auth.ok) return auth.response

  const { id } = await params
  if (!UUID_RE.test(id)) {
    return NextResponse.json({ error: "Task tidak ditemukan." }, { status: 404 })
  }

  const { data: task, error } = await auth.admin
    .from("pre_arrival_tasks")
    .select("id")
    .eq("id", id)
    .maybeSingle()

  if (error) {
    return NextResponse.json(
      {
        error: isMissingPreArrivalTable(error)
          ? "Tabel Pre Arrival belum ada. Jalankan supabase/sql/pre_arrival.sql."
          : "Gagal memuat task.",
      },
      { status: isMissingPreArrivalTable(error) ? 503 : 500 },
    )
  }
  if (!task) {
    return NextResponse.json({ error: "Task tidak ditemukan." }, { status: 404 })
  }

  const { data: events, error: eventError } = await auth.admin
    .from("pre_arrival_task_events")
    .select("id,task_id,action,from_status,to_status,reason,actor_email,created_at")
    .eq("task_id", id)
    .order("created_at", { ascending: false })
    .limit(50)

  if (eventError) {
    // Tabel audit belum dimigrasikan: jangan gagalkan halaman, beri tanda.
    return NextResponse.json(
      { ok: true, events: [], historyReady: false },
      { headers: { "Cache-Control": "no-store" } },
    )
  }

  return NextResponse.json(
    { ok: true, events: events ?? [], historyReady: true },
    { headers: { "Cache-Control": "no-store" } },
  )
}

export async function POST(request: Request, { params }: RouteContext) {
  const auth = await requirePreArrivalAdmin(request)
  if (!auth.ok) return auth.response

  const { id } = await params
  if (typeof id !== "string" || id.length === 0 || id.length > 100) {
    return NextResponse.json({ error: "Task tidak ditemukan." }, { status: 404 })
  }
  const { data: task, error } = await auth.admin
    .from("pre_arrival_tasks")
    .select("*")
    .eq("id", id)
    .maybeSingle()

  if (error) {
    return NextResponse.json({ error: "Gagal memuat task." }, { status: 500 })
  }
  if (!task) {
    return NextResponse.json({ error: "Task tidak ditemukan." }, { status: 404 })
  }

  let body: Record<string, unknown>
  try {
    body = (await request.json()) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: "Body harus JSON." }, { status: 400 })
  }

  const action = String(body.action ?? "")
  const now = new Date().toISOString()

  if (action === "proof-url") {
    if (!task.proof_path) {
      return NextResponse.json({ error: "Task ini belum punya bukti." }, { status: 404 })
    }
    if (!getR2Config()) {
      return NextResponse.json({ error: "R2 belum dikonfigurasi." }, { status: 503 })
    }
    try {
      const url = await presignProofView(task.proof_path)
      return NextResponse.json({ ok: true, url })
    } catch {
      return NextResponse.json({ error: "Gagal membuka bukti." }, { status: 502 })
    }
  }

  if (action === "use-master") {
    if (task.status === "dibatalkan") {
      return NextResponse.json({ error: "Task sudah dibatalkan." }, { status: 409 })
    }
    if (!String(task.customer_name_master ?? "").trim()) {
      return NextResponse.json({ error: "Nama master kosong; periksa customers_new." }, { status: 409 })
    }
    const { data, error: updateError } = await auth.admin
      .from("pre_arrival_tasks")
      .update({
        // “Gunakan master” berarti nama final mengikuti customers_new,
        // bukan typo dari CSV. customer_name_master tetap tersimpan.
        customer_name: task.customer_name_master,
        name_status: "ok",
        reviewed_at: now,
        reviewed_by: auth.userId,
        updated_at: now,
      })
      .eq("id", id)
      .select(
        "id,tanggal,freight_order,nopol,driver_id,driver_name,customer_id,customer_name,customer_name_master,name_status,phone,phone_status,no_delivery,urutan,status,proof_path,reviewed_at",
      )
      .maybeSingle()
    if (updateError) {
      return NextResponse.json({ error: "Gagal menyetujui task." }, { status: 500 })
    }
    return NextResponse.json({ ok: true, task: data })
  }

  if (action === "reopen") {
    if (!REOPENABLE_STATUSES.includes(task.status)) {
      return NextResponse.json(
        { error: "Hanya task selesai, gagal, atau dibatalkan yang bisa dibuka kembali." },
        { status: 409 },
      )
    }

    const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : ""
    if (reason.length < 5) {
      return NextResponse.json(
        { error: "Alasan koreksi wajib diisi minimal 5 karakter." },
        { status: 400 },
      )
    }

    // Update status + catat audit dalam satu transaksi di database.
    const { data, error: reopenError } = await auth.admin.rpc("reopen_pre_arrival_task", {
      p_task_id: id,
      p_reason: reason,
      p_actor_id: auth.userId,
      p_actor_email: auth.email,
    })

    if (reopenError) {
      const missing =
        isMissingPreArrivalTable(reopenError) || reopenError.code === "PGRST202"
      return NextResponse.json(
        {
          error: missing
            ? "Fitur koreksi belum aktif. Jalankan ulang supabase/sql/pre_arrival.sql."
            : "Gagal membuka kembali task.",
        },
        { status: missing ? 503 : 500 },
      )
    }

    const result = (data ?? {}) as {
      ok?: boolean
      code?: string
      from_status?: string
      to_status?: string
    }
    if (!result.ok) {
      if (result.code === "not_found") {
        return NextResponse.json({ error: "Task tidak ditemukan." }, { status: 404 })
      }
      if (result.code === "not_reopenable") {
        return NextResponse.json(
          { error: "Task sudah diproses ulang. Muat ulang daftar." },
          { status: 409 },
        )
      }
      return NextResponse.json({ error: "Gagal membuka kembali task." }, { status: 400 })
    }

    return NextResponse.json({
      ok: true,
      from_status: result.from_status,
      to_status: result.to_status,
    })
  }

  if (action === "cancel") {
    if (task.status === "selesai") {
      return NextResponse.json(
        { error: "Task sudah selesai; tidak bisa dibatalkan." },
        { status: 409 },
      )
    }
    const { data, error: updateError } = await auth.admin
      .from("pre_arrival_tasks")
      .update({ status: "dibatalkan", completed_at: now, updated_at: now })
      .eq("id", id)
      .select("id,status,completed_at")
      .maybeSingle()
    if (updateError) {
      return NextResponse.json({ error: "Gagal membatalkan task." }, { status: 500 })
    }
    return NextResponse.json({ ok: true, task: data })
  }

  return NextResponse.json({ error: "Aksi tidak dikenal." }, { status: 400 })
}
