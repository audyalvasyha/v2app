/** Tipe & label bersama untuk admin Pre Arrival dan PWA driver. */

export type PreArrivalTaskStatus =
  | "belum"
  | "wa_dibuka"
  | "terkirim"
  | "selesai"
  | "gagal"
  | "dibatalkan"

export type PreArrivalPhoneStatus = "ok" | "invalid"
export type PreArrivalNameStatus = "ok" | "beda"

export type PreArrivalFailureReason =
  | "toko_tutup"
  | "tidak_ada_orang"
  | "parkir_penuh"
  | "barang_ditolak"
  | "lainnya"

export interface PreArrivalCsvTask {
  tanggal: string
  freight_order: string
  nopol: string
  nama_delman: string
  customer_id: string
  customer_name: string
  no_delivery: string[]
  urutan: number
}

export interface PreArrivalTaskRow {
  id: string
  tanggal: string
  freight_order: string
  nopol: string
  driver_id: string | null
  driver_name: string | null
  customer_id: string
  customer_name: string
  customer_name_master: string
  name_status: PreArrivalNameStatus
  latitude: number | null
  longitude: number | null
  phone: string | null
  phone_status: PreArrivalPhoneStatus
  no_delivery: string[]
  urutan: number
  status: PreArrivalTaskStatus
  wa_opened_at: string | null
  proof_path: string | null
  proof_uploaded_at: string | null
  completed_at: string | null
  failure_reason: PreArrivalFailureReason | null
  failure_note: string | null
  reviewed_at: string | null
  created_at: string
  updated_at: string
}

/** Task yang dikirim ke PWA driver — tanpa proof_path/audit internal. */
export interface DriverTask {
  id: string
  tanggal: string
  freight_order: string
  nopol: string
  driver_name: string | null
  customer_id: string
  customer_name: string
  latitude: number | null
  longitude: number | null
  phone: string | null
  phone_status: PreArrivalPhoneStatus
  no_delivery: string[]
  urutan: number
  status: PreArrivalTaskStatus
  wa_opened_at: string | null
  proof_uploaded_at: string | null
  has_proof: boolean
  failure_reason: PreArrivalFailureReason | null
}

export interface DriverSessionInfo {
  id: string
  nama: string
  nopol: string
}

export interface DriverProfile {
  id: string
  nama: string
  nopol: string
  active: boolean
  created_at: string
  updated_at: string
}

export type PreArrivalTaskEventAction = "reopen"

/** Satu baris jejak audit koreksi status oleh admin. Append-only. */
export interface PreArrivalTaskEvent {
  id: string
  task_id: string
  action: PreArrivalTaskEventAction
  from_status: PreArrivalTaskStatus
  to_status: PreArrivalTaskStatus
  reason: string
  actor_email: string | null
  created_at: string
}

export interface ImportPreviewRow {
  key: string
  tanggal: string
  nopol: string
  freight_order: string
  customer_id: string
  customer_name: string
  customer_name_master: string | null
  name_status: PreArrivalNameStatus | null
  phone_masked: string | null
  phone_status: PreArrivalPhoneStatus | null
  driver_exists: boolean
  error: string | null
}

export interface ImportSummary {
  total: number
  valid: number
  needs_review: number
  invalid_phone: number
  missing_customers: number
  new_drivers: string[]
  errors: { row: string; message: string }[]
}

export interface ImportPreviewResponse {
  ok: true
  dryRun: true
  summary: ImportSummary
  rows: ImportPreviewRow[]
}

export interface ImportResultResponse {
  ok: true
  dryRun?: false
  summary: ImportSummary
  upserted: number
  skipped: number
  drivers_created: number
}

export interface PreArrivalTaskSummary {
  total: number
  belum: number
  wa_dibuka: number
  terkirim: number
  selesai: number
  gagal: number
  perlu_verifikasi: number
}

export const TASK_STATUS_LABEL: Record<PreArrivalTaskStatus, string> = {
  belum: "Belum dikabari",
  wa_dibuka: "WA dibuka",
  terkirim: "Terkirim (bukti)",
  selesai: "Selesai",
  gagal: "Gagal",
  dibatalkan: "Dibatalkan",
}

export type BadgeTone = "secondary" | "info" | "success" | "warning" | "destructive"

export const TASK_STATUS_BADGE: Record<PreArrivalTaskStatus, BadgeTone> = {
  belum: "secondary",
  wa_dibuka: "warning",
  terkirim: "info",
  selesai: "success",
  gagal: "destructive",
  dibatalkan: "secondary",
}

export const FAILURE_REASON_LABEL: Record<PreArrivalFailureReason, string> = {
  toko_tutup: "Toko tutup",
  tidak_ada_orang: "Tidak ada orang",
  parkir_penuh: "Parkir penuh",
  barang_ditolak: "Barang ditolak",
  lainnya: "Lainnya",
}

export const FAILURE_REASONS: PreArrivalFailureReason[] = [
  "toko_tutup",
  "tidak_ada_orang",
  "parkir_penuh",
  "barang_ditolak",
  "lainnya",
]


export function isFailureReason(value: unknown): value is PreArrivalFailureReason {
  return typeof value === "string" && FAILURE_REASONS.includes(value as PreArrivalFailureReason)
}
