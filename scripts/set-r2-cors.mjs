#!/usr/bin/env node
/**
 * Pasang CORS di bucket R2 supaya browser bisa upload lampiran langsung
 * ke R2 lewat presigned PUT.
 *
 * Tanpa CORS, preflight OPTIONS ditolak dan browser melaporkan
 * "Failed to fetch" walau URL presigned-nya valid.
 *
 * Pemakaian (dari root proyek, Node 20+):
 *   node --env-file=.env.local scripts/set-r2-cors.mjs
 *   node --env-file=.env.local scripts/set-r2-cors.mjs --show
 *   node --env-file=.env.local scripts/set-r2-cors.mjs --origins https://a.com,https://b.com
 *
 * Env yang dibutuhkan sama dengan route lampiran:
 *   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME
 */
import {
  GetBucketCorsCommand,
  PutBucketCorsCommand,
  S3Client,
} from "@aws-sdk/client-s3"

const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET_NAME } = process.env

const missing = [
  ["R2_ACCOUNT_ID", R2_ACCOUNT_ID],
  ["R2_ACCESS_KEY_ID", R2_ACCESS_KEY_ID],
  ["R2_SECRET_ACCESS_KEY", R2_SECRET_ACCESS_KEY],
  ["R2_BUCKET_NAME", R2_BUCKET_NAME],
]
  .filter(([, value]) => !value)
  .map(([name]) => name)

if (missing.length > 0) {
  console.error(`Env belum lengkap: ${missing.join(", ")}`)
  console.error("Jalankan dengan --env-file=.env.local, atau isi variabelnya di shell.")
  process.exit(1)
}

/** Origin aplikasi. Timpa dengan --origins atau env R2_CORS_ORIGINS. */
const DEFAULT_ORIGINS = [
  "https://transportbaganbatu.com",
  "https://www.transportbaganbatu.com",
  "https://driver.transportbaganbatu.com",
  "https://skr.transportbaganbatu.com",
  // Preview Vercel dapat hostname baru tiap deploy; satu wildcard menutup
  // semuanya tanpa harus menambah origin tiap kali deploy.
  "https://*.vercel.app",
  "http://localhost:3000",
]

const originsFlagIndex = process.argv.indexOf("--origins")
const originsArg =
  originsFlagIndex > -1 ? process.argv[originsFlagIndex + 1] : process.env.R2_CORS_ORIGINS
const origins = originsArg
  ? originsArg.split(",").map((origin) => origin.trim()).filter(Boolean)
  : DEFAULT_ORIGINS

const client = new S3Client({
  region: "auto",
  endpoint: `https://${R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  forcePathStyle: true,
  credentials: {
    accessKeyId: R2_ACCESS_KEY_ID,
    secretAccessKey: R2_SECRET_ACCESS_KEY,
  },
})

const showOnly = process.argv.includes("--show")

async function readCors() {
  const result = await client.send(new GetBucketCorsCommand({ Bucket: R2_BUCKET_NAME }))
  console.log(JSON.stringify(result.CORSRules ?? [], null, 2))
}

try {
  if (showOnly) {
    await readCors()
    process.exit(0)
  }

  const corsRule = {
    AllowedOrigins: origins,
    AllowedMethods: ["GET", "PUT", "HEAD"],
    AllowedHeaders: ["*"],
    ExposeHeaders: ["ETag"],
    MaxAgeSeconds: 3600,
  }

  await client.send(
    new PutBucketCorsCommand({
      Bucket: R2_BUCKET_NAME,
      CORSConfiguration: { CORSRules: [corsRule] },
    }),
  )
  console.log(`CORS bucket ${R2_BUCKET_NAME} tersimpan untuk origin:`)
  for (const origin of origins) console.log(`  - ${origin}`)
  console.log("\nKonfigurasi aktif:")
  await readCors()
} catch (error) {
  console.error("Gagal mengubah CORS bucket:", error?.message ?? error)
  process.exit(1)
}
