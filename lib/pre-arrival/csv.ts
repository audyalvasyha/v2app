import { normalizePlate } from "./format"
import type { PreArrivalCsvTask } from "./types"

/**
 * Parser CSV harian Pre Arrival.
 *
 * Header asli (dari SPKB) dapat berupa tab, koma, atau titik koma; parser
 * mendeteksi delimiter dari baris pertama. Nama kolom dinormalkan supaya
 * variasi spasi/titik/huruf besar tidak memecahkan import.
 */

export interface PreArrivalCsvError {
  rowNumber: number
  message: string
}

export interface PreArrivalCsvResult {
  tasks: PreArrivalCsvTask[]
  headerMap: { csvHeader: string; field: string }[]
  unknownHeaders: string[]
  errors: PreArrivalCsvError[]
  rowCount: number
}

type Field =
  | "tanggal"
  | "nopol"
  | "freight_order"
  | "nama_delman"
  | "no_delivery"
  | "customer_id"
  | "customer_name"
  | "urutan"

const FIELD_ALIASES: Record<string, Field> = {
  tanggal: "tanggal",
  tgl: "tanggal",
  date: "tanggal",

  nopol: "nopol",
  nopolisi: "nopol",
  nomorpolisi: "nopol",
  plat: "nopol",
  licenseno: "nopol",
  licenseplate: "nopol",

  freightorder: "freight_order",
  fo: "freight_order",
  nofo: "freight_order",
  nomorfo: "freight_order",

  namadelman: "nama_delman",
  driver: "nama_delman",
  namadriver: "nama_delman",
  namasopir: "nama_delman",
  sopir: "nama_delman",

  nodelivery: "no_delivery",
  nodo: "no_delivery",
  deliverynumber: "no_delivery",
  nomordo: "no_delivery",
  do: "no_delivery",

  customerid: "customer_id",
  idcustomer: "customer_id",
  kodecustomer: "customer_id",

  customername: "customer_name",
  namatoko: "customer_name",
  toko: "customer_name",
  store: "customer_name",

  urutan: "urutan",
  sequence: "urutan",
  seq: "urutan",
  nourut: "urutan",
  order: "urutan",
}

function normalizeHeader(raw: string): string {
  return raw
    .replace(/^\uFEFF/, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_.-]+/g, "")
}

function detectDelimiter(firstLine: string): string {
  const candidates = [",", "\t", ";"] as const
  let best: string = ","
  let bestCount = -1
  for (const candidate of candidates) {
    const count = firstLine.split(candidate).length - 1
    if (count > bestCount) {
      best = candidate
      bestCount = count
    }
  }
  return best
}

/** Parser sadar-kutip; delimiter dinamis (koma / tab / titik koma). */
function splitDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ""
  let inQuotes = false

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === delimiter) {
      row.push(cell)
      cell = ""
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++
      row.push(cell)
      cell = ""
      if (row.some((value) => value.trim() !== "")) rows.push(row)
      row = []
    } else {
      cell += ch
    }
  }
  if (cell !== "" || row.some((value) => value.trim() !== "")) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

function parseDate(raw: string): string | null {
  const value = raw.trim()
  if (!value) return null

  // 01.12.2026 / 1/12/2026 / 2026-12-01
  let match = /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(value)
  let day: number
  let month: number
  let year: number
  if (match) {
    day = Number(match[1])
    month = Number(match[2])
    year = Number(match[3])
  } else {
    match = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value)
    if (!match) return null
    year = Number(match[1])
    month = Number(match[2])
    day = Number(match[3])
  }

  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null
  }
  return `${year.toString().padStart(4, "0")}-${month.toString().padStart(2, "0")}-${day
    .toString()
    .padStart(2, "0")}`
}

function splitDeliveryNumbers(raw: string): string[] {
  return raw
    .split(/[,/;]+/)
    .map((value) => value.trim())
    .filter(Boolean)
}

/**
 * Baca CSV → task unik per (tanggal, FO, nopol, customer_id).
 * Baris dengan customer yang sama digabung; daftar no_delivery digabung.
 */
export function parsePreArrivalCsv(text: string): PreArrivalCsvResult {
  const clean = text.replace(/^\uFEFF/, "")
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? ""
  const delimiter = detectDelimiter(firstLine)
  const table = splitDelimited(clean, delimiter)

  if (table.length === 0 || table[0].every((cell) => !cell.trim())) {
    return {
      tasks: [],
      headerMap: [],
      unknownHeaders: [],
      errors: [{ rowNumber: 0, message: "File kosong atau header tidak terbaca." }],
      rowCount: 0,
    }
  }

  const rawHeaders = table[0].map((header) => header.trim())
  const fields: Array<Field | ""> = rawHeaders.map(
    (header) => FIELD_ALIASES[normalizeHeader(header)] ?? "",
  )

  const headerMap: { csvHeader: string; field: string }[] = []
  const unknownHeaders: string[] = []
  rawHeaders.forEach((csvHeader, index) => {
    const field = fields[index]
    if (field) headerMap.push({ csvHeader, field })
    else if (csvHeader) unknownHeaders.push(csvHeader)
  })

  const required: Field[] = ["tanggal", "nopol", "freight_order", "customer_id", "customer_name"]
  const missing = required.filter((field) => !fields.includes(field))
  if (missing.length > 0) {
    return {
      tasks: [],
      headerMap,
      unknownHeaders,
      errors: [
        {
          rowNumber: 1,
          message: `Kolom wajib tidak ditemukan: ${missing.join(", ")}.`,
        },
      ],
      rowCount: 0,
    }
  }

  const grouped = new Map<string, PreArrivalCsvTask>()
  const errors: PreArrivalCsvError[] = []
  let rowCount = 0

  for (let i = 1; i < table.length; i++) {
    const cells = table[i]
    const record: Partial<Record<Field, string>> = {}
    for (let c = 0; c < fields.length; c++) {
      const field = fields[c]
      if (field) record[field] = (cells[c] ?? "").trim()
    }

    if (Object.values(record).every((value) => !value)) continue
    rowCount++
    const rowNumber = i + 1

    const tanggal = parseDate(record.tanggal ?? "")
    const nopol = normalizePlate(record.nopol ?? "")
    const freightOrder = (record.freight_order ?? "").trim()
    const customerId = (record.customer_id ?? "").trim()
    const customerName = (record.customer_name ?? "").trim()

    if (!tanggal) {
      errors.push({ rowNumber, message: "Tanggal tidak valid (contoh yang didukung: 01.12.2026)." })
      continue
    }
    if (!nopol) {
      errors.push({ rowNumber, message: "Nopol kosong." })
      continue
    }
    if (!freightOrder) {
      errors.push({ rowNumber, message: "Freight order kosong." })
      continue
    }
    if (!customerId) {
      errors.push({ rowNumber, message: "customer_id kosong." })
      continue
    }
    if (!customerName) {
      errors.push({ rowNumber, message: "customer_name kosong." })
      continue
    }

    const urutanRaw = Number.parseInt(record.urutan ?? "", 10)
    const urutan = Number.isFinite(urutanRaw) && urutanRaw > 0 ? urutanRaw : rowNumber
    const deliveryNumbers = splitDeliveryNumbers(record.no_delivery ?? "")
    const key = `${tanggal}|${freightOrder}|${nopol}|${customerId}`

    const existing = grouped.get(key)
    if (existing) {
      for (const delivery of deliveryNumbers) {
        if (!existing.no_delivery.includes(delivery)) existing.no_delivery.push(delivery)
      }
      existing.urutan = Math.min(existing.urutan, urutan)
      if (!existing.nama_delman && record.nama_delman) existing.nama_delman = record.nama_delman
    } else {
      grouped.set(key, {
        tanggal,
        freight_order: freightOrder,
        nopol,
        nama_delman: (record.nama_delman ?? "").trim(),
        customer_id: customerId,
        customer_name: customerName,
        no_delivery: deliveryNumbers,
        urutan,
      })
    }
  }

  const tasks = [...grouped.values()].sort(
    (a, b) => a.urutan - b.urutan || a.nopol.localeCompare(b.nopol),
  )

  return { tasks, headerMap, unknownHeaders, errors, rowCount }
}

export const PRE_ARRIVAL_CSV_TEMPLATE = [
  "tanggal,nopol,freight_order,nama_delman,no_delivery,customer_id,customer_name",
  "01.12.2026,B9050SXV,3200551876,STM Joko Purnama,JBP0093307,110101983,Tk Putra Kembar",
].join("\n")
