import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3"
import { getSignedUrl } from "@aws-sdk/s3-request-presigner"

/**
 * Bukti screenshot Pre Arrival disimpan di bucket R2 yang sama dengan
 * lampiran komplain, tetapi di prefix terpisah. Bucket tetap privat.
 *
 * Env mengikuti route lampiran yang sudah ada:
 *   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME
 */

export const PROOF_PREFIX = "pre-arrival/"
export const PROOF_MAX_BYTES = 5 * 1024 * 1024
export const PROOF_TYPES = ["image/jpeg", "image/png", "image/webp"] as const
export type ProofContentType = (typeof PROOF_TYPES)[number]

export interface R2Config {
  accountId: string
  accessKeyId: string
  secretAccessKey: string
  bucket: string
}

let cachedClient: { key: string; client: S3Client } | null = null

export function getR2Config(): R2Config | null {
  const accountId = process.env.R2_ACCOUNT_ID
  const accessKeyId = process.env.R2_ACCESS_KEY_ID
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY
  const bucket = process.env.R2_BUCKET_NAME
  if (!accountId || !accessKeyId || !secretAccessKey || !bucket) return null
  return { accountId, accessKeyId, secretAccessKey, bucket }
}

function getClient(config: R2Config): S3Client {
  const key = `${config.accountId}:${config.accessKeyId}:${config.bucket}`
  if (cachedClient?.key === key) return cachedClient.client

  const client = new S3Client({
    region: "auto",
    endpoint: `https://${config.accountId}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
  })
  cachedClient = { key, client }
  return client
}

export function isProofContentType(value: unknown): value is ProofContentType {
  return typeof value === "string" && (PROOF_TYPES as readonly string[]).includes(value)
}

export function proofExtension(contentType: ProofContentType): "jpg" | "png" | "webp" {
  if (contentType === "image/png") return "png"
  if (contentType === "image/webp") return "webp"
  return "jpg"
}

export function proofKeyPrefix(tanggal: string, driverId: string, taskId: string): string {
  return `${PROOF_PREFIX}${tanggal}/${driverId}/${taskId}/`
}

/** Hanya object key yang dibuat route ini, bukan path sembarang di bucket. */
export function isSafeProofKey(value: unknown): value is string {
  if (typeof value !== "string") return false
  if (value.length < PROOF_PREFIX.length + 8 || value.length > 360) return false
  if (!value.startsWith(PROOF_PREFIX) || value.includes("..") || value.includes("\\")) return false
  return /^[A-Za-z0-9/_.-]+$/.test(value)
}

export async function presignProofUpload(params: {
  key: string
  contentType: ProofContentType
  size: number
}): Promise<string> {
  const config = getR2Config()
  if (!config) throw new Error("R2 belum dikonfigurasi.")
  return getSignedUrl(
    getClient(config),
    new PutObjectCommand({
      Bucket: config.bucket,
      Key: params.key,
      ContentType: params.contentType,
      ContentLength: params.size,
    }),
    { expiresIn: 5 * 60 },
  )
}

/** Content-Type paksa saat serve bukti, dari ekstensi key yang kita buat.
 *  Mencegah file HTML/JS yang di-upload dengan header palsu dirender
 *  sebagai halaman aktif saat admin membuka bukti di tab baru. */
export function proofContentTypeForKey(key: string): ProofContentType {
  if (key.endsWith(".png")) return "image/png"
  if (key.endsWith(".webp")) return "image/webp"
  return "image/jpeg"
}

export async function presignProofView(key: string): Promise<string> {
  const config = getR2Config()
  if (!config) throw new Error("R2 belum dikonfigurasi.")
  return getSignedUrl(
    getClient(config),
    new GetObjectCommand({
      Bucket: config.bucket,
      Key: key,
      // Paksa tipe image + inline agar browser tidak sniff sebagai HTML.
      ResponseContentType: proofContentTypeForKey(key),
      ResponseContentDisposition: "inline",
    }),
    { expiresIn: 60 * 60 },
  )
}

export async function headProof(
  key: string,
): Promise<{ contentLength: number; contentType: string } | null> {
  const config = getR2Config()
  if (!config) return null
  try {
    const result = await getClient(config).send(
      new HeadObjectCommand({ Bucket: config.bucket, Key: key }),
    )
    return {
      contentLength: Number(result.ContentLength ?? 0),
      contentType: String(result.ContentType ?? ""),
    }
  } catch {
    return null
  }
}
