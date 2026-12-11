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
  | "skr"
  | "akses_jalan"
  | "lainnya"

/** Kendala level FO/nopol, bukan level toko. */
export type PreArrivalFleetJenis = "kendala_armada" | "menginap"

export interface PreArrivalFleetEvent {
  id: string
  tanggal: string
  freight_order: string
  nopol: string
  jenis: PreArrivalFleetJenis
  alasan: string | null
  note: string | null
  active: boolean
  started_at: string
  ended_at: string | null
}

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
  skr_partial: boolean
  skr_note: string | null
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
  skr_partial: boolean
  skr_note: string | null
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
  skr: "SKR / tolak penuh",
  akses_jalan: "Akses jalan",
  lainnya: "Lainnya",
}

export const FAILURE_REASONS: PreArrivalFailureReason[] = [
  "toko_tutup",
  "tidak_ada_orang",
  "parkir_penuh",
  "barang_ditolak",
  "skr",
  "akses_jalan",
  "lainnya",
]

export const FLEET_JENIS_LABEL: Record<PreArrivalFleetJenis, string> = {
  kendala_armada: "Kendala armada",
  menginap: "Menginap",
}


export function isFailureReason(value: unknown): value is PreArrivalFailureReason {
  return typeof value === "string" && FAILURE_REASONS.includes(value as PreArrivalFailureReason)
}

export function isFleetJenis(value: unknown): value is PreArrivalFleetJenis {
  return value === "kendala_armada" || value === "menginap"
}
