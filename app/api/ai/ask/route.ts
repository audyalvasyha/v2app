import { NextResponse } from "next/server";
import { answerQuestion, AiError } from "@/lib/ai/gemini";
import { requireUserClient } from "@/lib/ai/user-client";
import { loadMemories, saveMemories, toPromptMemories } from "@/lib/ai/memory";
import { canView } from "@/lib/roles";
import { lookupUserRole } from "@/lib/roles-server";

/**
 * Endpoint chatbot analitik.
 *
 * ── Kenapa JWT user diteruskan, bukan pakai service_role ──
 *
 * Ini keputusan desain paling penting di seluruh fitur ini.
 *
 * Kalau route ini memakai SUPABASE_SERVICE_ROLE_KEY, maka setiap
 * query yang dibuat AI berjalan sebagai admin: melewati semua RLS.
 * Digabung dengan teks-to-SQL, itu berarti model — atau siapa pun
 * yang mengetik di kolom chat — punya jalur baca yang berbeda dari
 * yang kamu lihat di dashboard. `auth_lockdown.sql` jadi tidak berarti apa-apa.
 *
 * Jadi: route ini tidak pernah membaca SUPABASE_SERVICE_ROLE_KEY.
 * Ia meneruskan access token milik user yang sedang login, sehingga
 * query dijalankan dengan identitas user itu sendiri dan RLS
 * `authenticated_baca_*` tetap berlaku persis seperti di halaman lain.
 *
 * Praktisnya untuk Midaa: user login tetap hanya membaca baris yang
 * memang dia boleh baca, dan tidak ada jalur escalation, bahkan
 * token bocor.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Batas question dipotong di sini supaya prompt tidak bisa dipakai
// untuk menyelundupkan instruksi panjang.
const MAX_QUESTION_LENGTH = 500;

/**
 * Berapa pesan lampiran yang boleh dibawa sebagai konteks.
 *
 * Riwayat dikirim dari browser (yang menyimpannya di localStorage), jadi
 * nilainya datang dari klien dan TIDAK boleh dipercaya mentah-mentah.
 * Batas jumlah dan panjang per pesan wajib ditegakkan di sini — kalau
 * tidak, satu request bisa menyelundupkan puluhan ribu karakter ke
 * prompt dan menghabiskan kuota tanpa terlihat.
 */
const MAX_HISTORY_MESSAGES = 10;
const MAX_HISTORY_MESSAGE_LENGTH = 400;

// ── Rate limit per user ─────────────────────────────────────────
// Kuota Gemini gratis sangat kecil (~15 request/menit), dan SETIAP
// pertanyaan di sini memakan dua panggilan model (SQL lalu narasi).
// Tanpa batas ini, satu tab yang dikirim spam — atau satu script yang
// memegang sesi login — bisa menghabiskan seluruh kuota dalam hitungan
// detik dan mematikan fitur ini untuk semua orang sekaligus.
//
// Peta in-memory: berlaku per instance serverless (berkurang tiap cold
// start). Cukup untuk meredam spam dari satu proses; rate limit di edge
// tetap lebih kuat bila suatu saat diperlukan.
const RATE_LIMIT_PER_MINUTE = 8;
const RATE_WINDOW_MS = 60_000;
const recentHits = new Map<string, number[]>();

function withinRateLimit(userId: string): boolean {
  const now = Date.now();
  const list = (recentHits.get(userId) ?? []).filter(
    (t) => now - t < RATE_WINDOW_MS,
  );
  if (list.length >= RATE_LIMIT_PER_MINUTE) {
    recentHits.set(userId, list);
    return false;
  }
  list.push(now);
  recentHits.set(userId, list);
  // Jaga peta tetap kecil — kalau tidak, setiap user yang pernah
  // bertanya meninggalkan entri selamanya (kebocoran memori per-instance).
  if (recentHits.size > 2000) recentHits.clear();
  return true;
}

/**
 * Bersihkan riwayat percakapan dari klien.
 *
 * Riwayat dikirim browser sebagai JSON bebas bentuk, jadi isinya bisa
 * apa saja: bukan array, role ngawur, atau teks raksasa. Yang lolos ke
 * prompt hanya array berisi objek dengan role user/assistant dan teks
 * yang sudah dipotong — sisanya dibuang diam-diam, bukan error, karena
 * riwayat yang rusak tidak seharusnya membuat pertanyaan gagal.
 */
/**
 * Terjemahkan error PostgreSQL mentah jadi kalimat yang bisa dibaca user.
 *
 * Pesan bawaan Postgres — seperti "function pg_catalog.timezone(unknown,
 * text) does not exist" — berguna buat developer, tapi membingungkan buat
 * operator yang cuma mau tahu datanya. Detail aslinya tetap ditulis ke
 * log server (lihat pemanggilan console.error di bawah), jadi tidak ada
 * informasi yang hilang; yang diganti hanya lapisan yang dilihat user.
 *
 * Pesan yang memang sudah dirancang ramah user (dari exec_ai_query,
 * mis. "Hanya query SELECT yang diizinkan") diteruskan apa adanya.
 */
function friendlySqlError(message: string): string {
  const lower = message.toLowerCase();
  if (lower.includes("does not exist")) {
    return (
      "Query-nya belum nyambung dengan struktur data, jadi gagal dijalankan. " +
      "Detailnya sudah aku catat di server — coba tanya dengan kalimat yang sedikit berbeda ya."
    );
  }
  if (lower.includes("invalid input syntax")) {
    return "Ada bagian data yang formatnya tidak terbaca, jadi gagal dihitung. Coba longgarkan filter tanggalnya.";
  }
  if (lower.includes("syntax error")) {
    return "Query-nya gagal dijalankan. Detailnya sudah aku catat di server.";
  }
  return message;
}

function parseHistory(
  raw: unknown,
): Array<{ role: "user" | "assistant"; content: string }> {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is Record<string, unknown> =>
        typeof item === "object" && item !== null,
    )
    .filter((item) => item.role === "user" || item.role === "assistant")
    .map((item) => ({
      role: item.role as "user" | "assistant",
      content:
        typeof item.content === "string"
          ? item.content.slice(0, MAX_HISTORY_MESSAGE_LENGTH)
          : "",
    }))
    .filter((item) => item.content.trim().length > 0)
    .slice(-MAX_HISTORY_MESSAGES);
}

export async function POST(request: Request) {
  // Auth dulu, baru baca body: request tanpa JWT tidak perlu memicu parse
  // JSON/validasi yang bisa dipakai untuk spam ke route berbiaya AI.
  const auth = await requireUserClient(request)
  if (!auth.ok) return auth.response

  // Analisa (Tanya Midaa) khusus Super Admin. Menu saja tidak cukup: siapa
  // pun yang memegang JWT bisa memanggil route berbayar ini langsung.
  const { role } = await lookupUserRole(auth.value.email ?? "")
  if (!canView(role, "analisa")) {
    return NextResponse.json(
      { error: "Menu Analisa hanya untuk Super Admin." },
      { status: 403 },
    )
  }

  let question: unknown;
  let rawHistory: unknown = [];
  let rememberThis: unknown = false;
  let rawView: unknown = undefined;
  try {
    const body = await request.json();
    question = body?.question;
    rawHistory = body?.history;
    rememberThis = body?.remember === true;
    rawView = body?.view;
  } catch {
    return NextResponse.json(
      { error: "Body harus berupa JSON." },
      { status: 400 },
    );
  }

  if (typeof question !== "string" || !question.trim()) {
    return NextResponse.json(
      { error: "Pertanyaan tidak boleh kosong." },
      { status: 400 },
    );
  }
  if (question.length > MAX_QUESTION_LENGTH) {
    return NextResponse.json(
      { error: `Pertanyaan maksimal ${MAX_QUESTION_LENGTH} karakter.` },
      { status: 400 },
    );
  }

  // Auth + klien beridentitas user dilakukan di satu tempat
  // (`requireUserClient`) supaya route ini dan route /api/ai/memory
  // memakai aturan yang sama persis.
  const { client: userClient, userId } = auth.value;

  // Baru setelah identitas pasti: kuota dihitung per user, bukan per IP,
  // supaya refresh halaman atau IP kantor yang sama tidak saling
  // mematikan kuota. 429 (bukan 400) supaya jelas ini bukan kesalahan
  // dari isi pertanyaannya.
  if (!withinRateLimit(userId)) {
    return NextResponse.json(
      {
        error:
          "Terlalu banyak pertanyaan dalam waktu singkat. " +
          `Tunggu satu menit (maksimal ${RATE_LIMIT_PER_MINUTE} pertanyaan per menit).`,
      },
      { status: 429 },
    );
  }

  // ── Tanya AI, jalankan query, susun jawaban ────────────────────
  //
  // Dua lapis konteks ikut di sini: riwayat percakapan (jarak pendek)
  // dan memori jangka panjang milik user ini (lintas sesi). Keduanya
  // dibaca dengan klien user yang sama, jadi RLS tetap berlaku.
  const memories = await loadMemories(userClient);

  try {
    const result = await answerQuestion(
      question.trim(),
      async (sql) => {
        const { data, error } = await userClient.rpc("exec_ai_query", {
          p_query: sql,
        });
        if (error) {
          // Pesan dari exec_ai_query sengaja dibuat ramah user (mis.
          // "Hanya query SELECT yang diizinkan"), jadi apa adanya
          // sudah informatif.
          //
          // SQL-nya ikut dicatat di log server (bukan dikirim ke browser)
          // supaya kegagalan seperti "function to_char(text, unknown) does
          // not exist" bisa langsung dilihat query mana yang menyebabkannya —
          // tanpa itu, kita cuma menebak dari pesan error Postgres.
          console.error("[ai/ask] SQL gagal:", { sql, error: error.message });
          // Dua lapis informasi: `message` yang dilihat user sudah
          // diterjemahkan jadi kalimat ramah, sementara `detail`
          // menyimpan pesan Postgres apa adanya. Detail inilah yang
          // dibaca model saat mencoba memperbaiki query-nya sendiri —
          // tanpa itu, dia hanya diberi tahu "gagal" tanpa alasan.
          throw new AiError(
            friendlySqlError(error.message),
            "sql",
            error.message,
          );
        }
        return (data as Array<Record<string, unknown>>) ?? [];
      },
      {
        history: parseHistory(rawHistory),
        memories: toPromptMemories(memories.items),
        // Konteks menu UI — dipotong sebelum masuk prompt. Kepercayaan
        // rendah konten-nya (dari klien), tapi model hanya memakai ini
        // sebagai hint, dan gemini.ts mem-whitelist id menu yang sah.
        view: typeof rawView === "string" ? rawView.slice(0, 30) : undefined,
      },
    );

    // Menyimpan memori baru adalah bonus, bukan syarat.
    // Kalau tabelnya belum ada (script SQL belum dijalankan) atau insert
    // gagal, jawaban di bawah tetap dikirim — kemampuan mengingat tidak
    // boleh menjatuhkan fitur yang sudah berhasil dihitung.
    // Tombol "ingat ini" di panel chat: kalau menyala, kalimat user
    // sendiri ikut disimpan apa adanya, tanpa menunggu keputusan model.
    //
    // Alasannya: ekstraksi otomatis itu saran, bukan jaminan — dan user
    // yang menekan tombol sudah menyatakan niatnya dengan sendirinya. saveMemories
    // tetap yang memutuskan, karena dia yang buang duplikat dan memangkas
    // daftar lama.
    const forced = rememberThis ? [question.trim().slice(0, 300)] : [];
    const saved = await saveMemories(userClient, userId, [
      ...result.remembered,
      ...forced,
    ]);

    return NextResponse.json({
      sql: result.sql,
      rows: result.rows,
      answer: result.answer,
      remembered: saved.map((item) => item.content),
      saran: result.saran ?? [],
    });
  } catch (error) {
    if (error instanceof AiError) {
      // 503 untuk rate limit: ini kondisi sementara, bukan permintaan
      // yang salah. Status 400 akan membuat klien (dan kamu saat debug)
      // mengira pertanyaannya bermasalah, padahal masalahnya di sisi kita.
      const status =
        error.kind === "config" || error.kind === "auth"
          ? 500
          : error.kind === "rate"
            ? 503
            : 400;
      return NextResponse.json({ error: error.message }, { status });
    }
    // Jangan kirim detail tak terduga ke browser — bisa memuat
    // informasi internal yang tidak perlu dilihat pengguna.
    console.error("[ai/ask] tidak terduga:", error);
    return NextResponse.json(
      { error: "Terjadi kesalahan saat memproses pertanyaan." },
      { status: 500 },
    );
  }
}
