# Transport Management System — Midaa

Dasbor operasional untuk mengelola armada kendaraan: inventaris unit, riwayat perbaikan,
analisa ban, pengingat servis, sisa kiriman (SKR), dan pengiriman outbound — agar tim lapangan dan
tim administrasi membaca angka yang sama.

![Next.js](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=next.js)
![React](https://img.shields.io/badge/React-19-149ECA?style=flat-square&logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript)
![Tailwind CSS](https://img.shields.io/badge/Tailwind-4-06B6D4?style=flat-square&logo=tailwindcss)
![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-3ECF8E?style=flat-square&logo=supabase)
![Vercel](https://img.shields.io/badge/Vercel-Deploy-000000?style=flat-square&logo=vercel)

---

## Fitur

### Akses Login (Autentikasi)
Seluruh aplikasi berada di balik **gerbang login Supabase Auth** — hanya user
terdaftar yang bisa mengakses:

- Pengunjung yang belum masuk otomatis disodori halaman login; sesi tersimpan
  dan tetap aktif antar kunjungan sampai tombol **Keluar** ditekan di sidebar
  (yang juga menampilkan nama tampilan user, bukan email).
- Akun yang sama dipakai dashboard dan halaman import SKR
  (`skr.transportbaganbatu.com`) — satu login untuk semuanya.
- **Membuat user baru**: Supabase Dashboard → Authentication → Users →
  Add user (email + password). Peran dibaca dari kolom `role` di
  `public.users`: `Super Admin` (semua menu, termasuk Analisa), `Supervisor`
  (semua menu kecuali Analisa), `Field Koordinator` (menu operasional:
  Complaint Board, SKR, Pengiriman, Cuaca, Traffic, About). Role kosong atau
  tidak dikenal dianggap terbatas. Isi `full_name` supaya sidebar dan atribusi
  Complaint Board menampilkan nama orang, bukan email. Jalankan
  `supabase/sql/user_roles.sql` untuk membuat RPC `app_user_names` yang dipakai
  lintas user. Tabel peran lama sudah tidak dipakai dan boleh dihapus. Setelah
  beralih ke `public.users`, jalankan `supabase/sql/user_roles.sql` lebih
  dulu, lalu `supabase/sql/auth_lockdown.sql`, `supabase/sql/tasks.sql`, dan
  `supabase/sql/skr_upload.sql` di SQL Editor supaya helper RLS dan RPC
  membaca peran dari `public.users`.
- **Penting — matikan pendaftaran mandiri**: Authentication → Sign In /
  Providers → Email → matikan "Allow new users to sign up", supaya orang luar
  tidak bisa membuat akun sendiri dan lolos sebagai user terdaftar.
- **Penguncian data (disarankan)**: jalankan `supabase/sql/auth_lockdown.sql`
  di SQL Editor (sekali, aman diulang) supaya API Supabase menolak pembacaan
  tanpa login — tanpa ini, kunci anon yang tertanam di browser masih bisa
  dipakai menarik data langsung lewat API.   Tabel yang dikunci: `equipment`,
  `maintenance_histories`, `service_logs`, `armada_outbound`, `skr_detail`,
  dan `customers` (backup) + `customers_new` — equipment/maintenance/service
  logs kini **khusus Super Admin dan Supervisor**, sedangkan
  SKR/outbound/customers tetap bisa dibaca user terbatas.
  Form Complaint Board tetap bisa menampilkan daftar nopol untuk user terbatas
  lewat RPC `app_equipment_plates()` yang hanya mengembalikan kolom nopol.
  Tabel `customers` (backup) dan `customers_new` ini berisi PII dan dikunci
  **per-kolom**: `authenticated` hanya boleh membaca `customer_id` +
  `customer_name`, jadi tidak ada jalur baca (dashboard, chatbot Tanya Data,
  atau query manual) yang bisa menarik kolom PII-nya. Setelah script
  dijalankan, cron reminder wajib memakai `SUPABASE_SERVICE_ROLE_KEY` (lihat
  Konfigurasi Environment).

### Dashboard
Ringkasan satu layar untuk inventaris unit, ketersediaan, biaya, dan jadwal servis.

- **6 kartu statistik**: total unit, unit tersedia (+persentase kapasitas), biaya 30 hari
  beserta delta persen dibanding 30 hari sebelumnya, rata-rata biaya per unit, servis
  terlewat, dan total biaya keseluruhan.
- **Panel "Perlu Tindakan Segera"**: 5 unit dengan prioritas servis tertinggi (terlewat →
  segera → aman), lengkap dengan tombol pintas ke Servis Rutin.
- **Grafik tren biaya** harian selama 3 bulan terakhir, tanpa mengubah sumber data.
- **Distribusi Status Unit**: bar bertumpuk per status asli + legenda persentase.
- **Ringkasan 30 Hari**: jumlah entri perbaikan, unit paling boros, dan biaya tertinggi.
- **Riwayat terbaru**: label waktu relatif ("Hari ini", "Kemarin", "12 hari lalu"),
  nomor plat, serta penanda *outlier* untuk biaya ≥ 2× rata-rata.

### Servis Rutin
- Chip KPI untuk memfilter status: Terlewat, Segera, Aman, Tanpa jadwal.
- Urutan berdasarkan prioritas, jarak servis (hari/km), dan biaya.
- Klik Equipment ID atau angka odometer untuk menyalin; odometer disalin tanpa titik.
- Bar progres siklus servis per unit; baris bisa diklik untuk membuka riwayat servis.
- Pagination internal.

### Equipment
- Empat kartu statistik armada, pencarian + filter status yang saling tersinkron.
- Kolom biaya dan riwayat per unit beserta bar relatif terhadap unit termahal.
- Panel detail expand: identitas unit, status, odometer, dan Siklus servis.
- Pagination internal serta banner error/cache.

### Histories
- Rentang waktu siap pakai (30 hari, 3 bulan, 6 bulan, semua waktu) dan pengurutan.
- Dikelompokkan per bulan dengan subtotal, bar biaya relatif, dan penanda *outlier*.
- Ringkasan total periode.

### Ban
Menu khusus pengeluaran ban per unit. Ban tidak punya tabel sendiri di
database — pencatatannya ikut pada riwayat perbaikan, di kolom uraian
(`maintenance_histories.nama_barang_atau_jasa`), jadi semua yang tampil
di sini diturunkan dari teks catatan tersebut:

- **Kartu ringkas**: biaya ban, jumlah entri, perkiraan jumlah ban
  terpasang (+ rata-rata biaya per ban), dan unit terdampak.
- **Tren bulanan**: grafik biaya ban per bulan; bulan dengan biaya
  tertinggi disorot penuh, sisanya diredupkan.
- **5 unit dengan biaya ban tertinggi**: jumlah entri, jumlah ban, dan
  tanggal ganti terakhir.
- **Peta ban yang bisa diklik**: gambar rangka moda dari atas
  (`public/tyre-chassis-top.svg`) dengan lima hotspot roda — depan
  kiri/kanan, belakang kiri/kanan (dobel), dan ban serap.
  **Interaktifnya hanya hidup setelah satu nomor polisi dipilih** (lewat
  pemilih nopol, daftar 5 unit dengan biaya ban tertinggi, atau nopol pada
  tabel rincian). Hotspot yang diklik lalu menampilkan data ban milik nopol
  itu saja: jumlah entri, jumlah ban, biaya, rentang tanggal, dan daftar
  uraiannya. Legenda di bawah gambar memakai tombol yang sama dengan
  hotspot, supaya peta tetap bisa dipakai di layar sempit.
- **Chip filter berhitung**: jenis pekerjaan (ganti / perbaikan-roker /
  aksesori / lainnya) dan posisi roda (depan / belakang / serap /
  campuran).
- **Tabel rincian**: tanggal, unit, uraian, badge jenis & posisi, jumlah
  ban, dan biaya dengan bar relatif — plus export CSV dan paginasi. Nopol
  pada tabel bisa diklik untuk memuat peta ban unit tersebut.
- **Cara membacanya jujur**: catatan yang tidak menuliskan detailnya
  (mis. hanya "GANTI BAN") masuk hitungan "lainnya" dan tidak dikasih
  posisi. Jumlah ban dibaca dari angka yang menempel pada satuan
  ("2PCS", "3 BH"), dan angka di atas 10 diabaikan supaya ukuran ban
  pada catatan ("PASANG BAN 175-65-14") tidak terhitung sebagai 175 ban.
- **Hotspot tidak pernah mengarang posisi**: catatan yang tidak menyebut
  posisi roda tidak dikaitkan ke hotspot mana pun, dan jumlahnya
  ditampilkan sebagai pengingat di bawah peta. Catatan yang menyebut axle
  tapi tidak menyebut sisi ("GANTI BAN DEPAN") dihitung untuk kedua roda
  axle itu dengan penanda eksplisit, supaya angka yang terlihat di roda
  sebelah transparan bisa dibaca sebagai mana yang sebenarnya dihitung dua
  kali.

### SKR — Sisa Kiriman
Dasbor sisa kiriman dari tabel `skr_detail` (parsing tanggal & nilai dipindah ke database
lewat view `skr_ringkasan`):

- **Kartu ringkas**: total qty, total nilai, toko terlibat, alasan POD terbanyak.
- **Tren harian**: grafik kolom berkelompok bulan terakhir vs bulan sebelumnya per
  tanggal 1–31, dengan toggle metrik Qty/Nilai, total per bulan, dan indikator selisih
  yang dibaca dari sisi perbaikan (turun = hijau, naik = primer).
- **Jendela otomatis**: bila bulan berjalan belum berisi (awal bulan), grafik bergeser
  sendiri membandingkan dua bulan terakhir yang punya data.
- **5 Toko dengan SKR Terbesar**: nama toko dari join tabel `customers`, lengkap jumlah
  dokumen, qty, dan nilai — klik baris untuk membuka rincian dokumennya (nomor dokumen,
  tanggal, plat, sales, alasan).
- **Peringkat Armada & Sales**: top/bottom 5 per metrik aktif.
- **Filter**: rentang tanggal (popover preset WIB), pencarian toko/plat/sales/alasan,
  dan chip kategori POD berhitung.
- **Toolbar konsisten** dengan menu Pengiriman: tanggal + pencarian sejajar satu baris.

### Pengiriman
- Tiga tile metrik di atas tabel: **Average Scan Out** (rata-rata waktu order dibuat sampai scan out, format `hh:mm:ss`), **Total Mobil Belum Scan Out** (nopol unik tanpa jam keluar/masuk), dan **Total Pengiriman** (jumlah baris pada rentang tanggal aktif).
- Tabel `armada_outbound` dengan filter rentang tanggal WIB + pencarian. Tanggal FO dan filter tanggal mengikuti `pre_arrival_tasks.tanggal` (tanggal expected departure Pre Arrival) untuk freight_order + nopol yang sama; FO tanpa task Pre Arrival tetap memakai aturan lama (`jam_out` untuk tabel, `created_at` untuk pending). Data diambil lewat `/api/outbound`.
- Status keberangkatan per durasi tempuh; export CSV dari sisi klien dengan jam Out/In dalam WIB (UTC+7, format `YYYY-MM-DD HH:mm:ss`).

### Import SKR (sub-app `skr.transportbaganbatu.com`)
Halaman `/skr/input` terproteksi **Supabase Auth** — login yang sama dengan
dashboard utama:

- Upload CSV dengan **pemetaan header longgar** — spasi/kapital pada header asli
  ("Delivery Number", "SKR Value", dst.) dikenali otomatis ke kolom database.
- **Upsert harian**: kombinasi `delivery_number + pod_date + skr_base_unit +
  skr_sales_unit + skr_value` jadi sidik jari — baris yang ada ditimpa, yang baru
  ditambah, data hari sebelumnya tetap aman. (Nilai klaim ikut jadi kunci karena
  ada kasus nyata DO & tanggal sama, qty 0, tapi nilai berbeda.)
- Seluruh batch berjalan dalam **satu transaksi atomik** via RPC `upsert_skr_detail`;
  gagal di tengah berarti tidak ada yang berubah.
- Preview 8 baris pertama + peta header sebelum unggah; unduh template CSV standar.
- Middleware mengarahkan subdomain `skr.transportbaganbatu.com` ke halaman ini.

### Tanya Data (chatbot AI)

Panel mengambang di kanan bawah setiap halaman — tanya data dalam bahasa
sehari-hari, misal "SKR kita kenapa tinggi bulan ini?", dan jawabannya
dihitung dari angka asli di database, bukan dikarang.

Alurnya dua tahap: pertanyaanmu diubah jadi SQL, SQL jalan, lalu hasilnya
dibalik ke AI untuk ditulis menjadi kalimat. AI **tidak pernah** melihat
angka sebelum query benar-benar dieksekusi, sehingga tidak mungkin
mengarang angka. Tabel hasil mentah dan SQL-nya bisa dibuka di setiap
jawaban supaya jawabannya selalu bisa diperiksa.

- **View ringkasan**: `ai_skr_bulanan`, `ai_skr_mom` (bandingkan bulan ini
  vs bulan lalu), `ai_skr_alasan`, `ai_biaya_bulanan`, plus
  `ai_outbound_harian` / `ai_outbound_bulanan` / `ai_outbound_parsed`
  untuk pengiriman — angka sudah bertipe numerik, jadi model tidak salah
  menjumlahkan. `jam_out` dan `jam_in` ternyata bertipe **TEXT** di
  database, jadi parsing dipindah ke view (bukan casting di dalam query
  model) supaya tidak pernah salah tipe lagi. `ai_outbound_parsed` juga
  menyediakan kolom `durasi_menit` (durasi per perjalanan dalam menit),
  supaya pertanyaan seperti “ada outbound yang lebih 24 jam?” cukup dijawab
  dengan `durasi_menit > 1440`.
- **Query yang gagal diperbaiki sendiri**: kalau SQL pertama salah (mis.
  nama kolom yang tidak ada), pesan error asli dari PostgreSQL dikirim
  kembali ke model sebagai bekal, dan ia menulis ulang query-nya — satu
  kali percobaan. Model yang diberi tahu “gagal” tanpa alasan hanya akan
  mengulang kesalahan yang sama.
- **Pertanyaan di luar data** (sapaan, “siapa kamu”, pertanyaan identitas)
  dijawab tanpa query sama sekali, memakai persona dan ingatan yang
  tersimpan. Midaa tidak mengarang nama peran untuk dirinya sendiri, dan
  soal orang lain dia hanya menjawab dari ingatan atau data — kalau tidak
  ada, bilang tidak tahu.
- **Gaya jawaban santai & ramah**: jawaban ditulis seperti rekan kerja yang
  nemenin cek data (bukan gaya laporan), maksimal 4 kalimat, satu
  paragraf, tanpa markdown. Data & angka tetap terkunci hasil query.
- **Warna panel sendiri**: permukaan chat memakai token `--ai-panel`
  (bukan `--muted`/`--card`, yang nyaris sama dengan latar sehingga panel
  terlihat seperti lubang). Nilai untuk mode gelap dan terang dipilih dari
  pengukuran kontras — 1.46:1 dan 1.35:1 terhadap latar — supaya panel
  selalu terbaca sebagai lapisan di atas, sementara teksnya tetap 12:1.
- **Tombol mengambang tidak menutupi paginasi**: tombol Tanya Midaa
  menyingkir sendiri saat halaman di-scroll ke bawah dan muncul lagi
  kalau user scroll naik atau berhenti, dan konten diberi `pb-28` supaya
  kontrol paginasi selalu bisa di-scroll keluar dari bawah tombol.
- **Memori jangka panjang**: Midaa mengingat preferensi dan kebiasaan kerja
  kamu (mis. “selalu pakai rentang 3 bulan”). Butir memori diambil dari
  jawaban yang baru diberikan, tanpa panggilan model tambahan, dan hanya
  yang berlaku jangka panjang — angka hasil query tidak pernah disimpan
  karena cepat basi. Tombol **Ingatan** di kepala panel menampilkan,
  menambah, menghapus, atau melupakan semua catatan tersebut.
- **Riwayat percakapan** tersimpan di `localStorage` sehingga reload atau
  pindah halaman tidak menghapus konteks — 10 pesan terakhir ikut dikirim
  sebagai konteks ke server supaya pertanyaan lanjutan (“yang bulan lalu
  berapa?”) punya referensinya. Ada tombol **Bersihkan** di kepala panel.
  Kuota dibatasi 8 pertanyaan per menit per user (429 bila lewat) supaya
  kuota Gemini tidak habis oleh spam.
- **Complaint Board**: Midaa bisa membaca ringkasan komplain lewat view
  `ai_tasks` — isi komplain, status, umur tiket, nopol, dan nomor pengiriman.
  Path attachment dan email user tidak ikut terekspos ke model.
- **Halaman Tentang**: pertanyaan tentang fitur, versi, atau pengembang
  dijawab dari konten yang sama dengan halaman Tentang (`lib/about.ts`),
  bukan tebakan model.
- **Keamanan**: query hanya bisa `SELECT`, dibatasi 200 baris dan timeout
  8 detik. Dijalankan dengan **JWT milik user yang sedang login**, bukan
  service role, sehingga RLS dari `auth_lockdown.sql` tetap berlaku —
  tidak ada jalur baca yang bisa dilewati lewat kolom chat.

#### Setup

1. Jalankan berurutan di SQL Editor (semua aman diulang):
   `auth_lockdown.sql` → `salesman.sql` → `customers_new.sql` →
   `skr_ringkasan.sql` → `ai_query.sql` → `tasks.sql` → `ai_tasks.sql` →
   `ai_memory.sql`.
   Urutan itu penting: `auth_lockdown.sql` prepares grant untuk
   `authenticated`, `customers_new.sql` membuat tabel customer aktif +
   view `customers_ringkas`, `skr_ringkasan.sql` me-join ke tabel
   `salesman`, dan `ai_query.sql` membaca keduanya. `ai_tasks.sql` membaca tabel `tasks`,
   jadi jalankan setelah `tasks.sql`. `ai_memory.sql` opsional — tanpa
   script ini Tanya Midaa tetap jalan normal, hanya tidak mengingat
   apa-apa (panel **Ingatan** akan menampilkan petunjuk setup).
2. Isi `GOOGLE_API_KEY` di Vercel (Project → Settings → Environment
   Variables), lalu redeploy. **Jangan** pakai prefix `NEXT_PUBLIC_`
   atau key ikut ke bundle browser.
3. Verifikasi (jalankan di SQL Editor):
   ```sql
   select public.exec_ai_query('select bulan, total_nilai from ai_skr_bulanan order by bulan desc limit 3');
   select public.exec_ai_query('delete from skr_detail');  -- harus DITOLAK
   -- kolom durasi_menit harus ada; 0 baris berarti memang tidak ada
   -- outbound yang lebih 24 jam
   select public.exec_ai_query('select no_polisi, durasi_menit from ai_outbound_parsed where durasi_menit > 1440 order by durasi_menit desc limit 20');
   -- kolom salesman_nama harus ada di view skr_ringkasan
   select public.exec_ai_query('select salesman, salesman_nama, supervisor, kode_area from ai_sales_bulanan limit 5');
   ```

---

### Tentang
- Spesifikasi teknis, cakupan kemampuan aplikasi, dan profil pengembang.

---

## Catatan Performa

- **Dead-code**: komponen & dependensi sisa template v0 sudah dibersihkan.
  Cek berkala dengan `node scripts/find-unused.mjs` — daftar file yang tak
  terjangkau dari entrypoint `app/`, plus kandidat dependensi yang bisa dicabut.
- **Code splitting per tab**: tiap menu dimuat lewat `next/dynamic`
  (`ssr: false`) sehingga chart `recharts` dan tabel besar baru diunduh saat
  tabnya dibuka.
- **Build**: type checking aktif saat `next build` (`ignoreBuildErrors: false`).

---

## Tumpukan Teknologi

| Lapisan | Teknologi |
| --- | --- |
| Framework | Next.js 16 (App Router, Turbopack) |
| UI | React 19.2, TypeScript 5 |
| Styling | Tailwind CSS v4, shadcn/ui, Radix UI, `lucide-react` |
| Visualisasi | Recharts 2.15 |
| Data | Supabase (PostgreSQL) via `@supabase/supabase-js` |
| State | React Context + hooks kustom |
| Ikon | Lucide React |
| Uji | Vitest (parser CSV & pembacaan uraian ban) |
| Hosting | Vercel |

---

## Menjalankan Secara Lokal

Repo ini memakai **npm** (berkas `package-lock.json`).

```bash
# 1. Pasang dependensi
npm install

# 2. Siapkan environment
cp .env.example .env.local   # lalu isi nilainya

# 3. Jalankan server pengembangan
npm run dev
```

Buka [http://localhost:3000](http://localhost:3000).

### Perintah yang Tersedia

```bash
npm run dev     # server pengembangan (Turbopack)
npm run build   # build produksi
npm run start   # jalankan hasil build produksi
npm run lint    # ESLint
npm test        # unit test parser CSV (Vitest)
npx tsc --noEmit  # pemeriksaan tipe tanpa emit
```

---

## Konfigurasi Environment

Buat berkas `.env.local` di root proyek:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon-public-key>

# Wajib setelah supabase/sql/auth_lockdown.sql dijalankan — dipakai cron
# reminder membaca data melewati RLS. Ambil di Supabase Dashboard →
# Project Settings → API → service_role. JANGAN pakai prefix NEXT_PUBLIC
# agar tidak pernah ikut ke bundle browser.
SUPABASE_SERVICE_ROLE_KEY=<service-role-key>

# Untuk fitur chatbot Tanya Data — ambil di Google AI Studio.
# WAJIB tanpa prefix NEXT_PUBLIC_, kalau tidak key-nya masuk bundle browser.
GOOGLE_API_KEY=<gemini-api-key>
# Opsional: override model. Jangan set ke gemini-2.5-flash — model itu sudah
# tidak tersedia untuk key baru (balas 404). Default memakai alias
# gemini-flash-latest yang selalu menunjuk ke flash terbaru.
GEMINI_MODEL=gemini-flash-latest

# Cloudflare R2 — lampiran Complaint Board. Server-only, JANGAN pakai prefix
# NEXT_PUBLIC_. Buat bucket privat + API token R2 dengan izin Object Read & Write.
R2_ACCOUNT_ID=<cloudflare-account-id>
R2_ACCESS_KEY_ID=<r2-access-key-id>
R2_SECRET_ACCESS_KEY=<r2-secret-access-key>
R2_BUCKET_NAME=<bucket-name>
```

Bucket R2 harus mengizinkan CORS untuk upload langsung dari browser:
method `PUT, GET, HEAD`, allowed headers `*`, dan origin domain aplikasi
(atau `*` karena akses file tetap memakai presigned URL berumur pendek).
Tanpa CORS, upload gagal dengan pesan `Failed to fetch` walaupun URL
presigned-nya valid, karena preflight `OPTIONS` ditolak R2. Tambahkan origin
domain yang benar-benar dibuka user. Preview Vercel berganti hostname setiap
deploy, jadi `https://*.vercel.app` dipakai supaya upload langsung dari
browser tetap jalan tanpa mengubah CORS tiap deploy. Kalau dashboard menolak
wildcard, ganti entri itu dengan `*`.

Pasang sekali dengan skrip (Node 20+):

```bash
node --env-file=.env.local scripts/set-r2-cors.mjs
node --env-file=.env.local scripts/set-r2-cors.mjs --show
```

Atau tempel manual di Cloudflare Dashboard → R2 → bucket → Settings →
CORS Policy:

```json
[
  {
    "AllowedOrigins": [
      "https://transportbaganbatu.com",
      "https://www.transportbaganbatu.com",
      "https://driver.transportbaganbatu.com",
      "https://skr.transportbaganbatu.com",
      "https://*.vercel.app",
      "http://localhost:3000"
    ],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

Kalau browser tetap tidak bisa menjangkau R2 (mis. jaringan kantor
memblokir domain R2), lampiran sampai 4 MB otomatis dikirim lewat route
server `/api/attachments` sebagai cadangan.
File lampiran disimpan di bucket privat; browser menerima presigned URL
dari `/api/attachments`, bukan access key R2. Complaint Board menyimpan dua
lampiran terpisah: foto bukti komplain dan dokumentasi penyelesaian — yang
kedua wajib diunggah saat status diubah ke **Selesai**. Jalankan ulang
`supabase/sql/tasks.sql` agar constraint database yang menolak status Selesai
tanpa dokumentasi ikut terpasang.

Variabel cron email (Vercel Cron):

```bash
# WAJIB — endpoint menolak semua request tanpa header ini (fail-closed).
# Isi dengan string acak panjang; Vercel Cron mengirimkannya otomatis
# sebagai `Authorization: Bearer <CRON_SECRET>`.
CRON_SECRET=<string-acak-panjang>

RESEND_API_KEY=<resend-api-key>       # wajib agar email terkirim
REMINDER_EMAIL_TO=<penerima>           # opsional, reminder servis
REMINDER_EMAIL_CC=<cc-koma-koma>       # opsional, reminder servis
COMPLAINT_REMINDER_TO=<email-admin>    # opsional, default admin utama
```

`api/cron/service-reminder` mengirim jadwal servis tiap 09.00 WIB.
`api/cron/complaint-reminder` mengirim digest komplain tiap 08.00 WIB hanya
jika ada tiket berumur 3 hari+; tiket 7 hari+ ditandai terlambat. Penerima
digest default adalah admin utama dan bisa dioverride lewat
`COMPLAINT_REMINDER_TO`.

Dua variabel pertama wajib; service-role baru dibutuhkan setelah akses data
dikunci khusus user terdaftar (sebelum itu cron masih berjalan dengan klien
anon). Klien Supabase dibuat secara **lazy** dan defensif: jika env belum
terisi, aplikasi tetap berjalan dan menampilkan pesan error di dalam UI —
bukan halaman kosong.

Di Vercel, kedua variabel yang sama diisi di Project → Settings → Environment Variables
untuk environment Production dan Preview.

> Jangan pernah meng-commit berkas `.env.local`.

---

## Struktur Data (Supabase)

### Tabel baca dashboard

| Tabel | Isi |
| --- | --- |
| `equipment` | Inventaris unit: plat, tahun, odometer, status |
| `maintenance_histories` | Riwayat perbaikan per unit + biaya (IDR) |
| `service_logs` | Jadwal servis: terakhir & berikutnya (tanggal + odometer) |
| `armada_outbound` | Pengiriman: freight order, plat, jam keluar/kembali |
| `customers` | **Backup** master customer lama — tidak dibaca aplikasi |
| `customers_new` | Master customer aktif: `customer_id`, `customer_name`, `old_sold_to_party`, `telephone_number`, `latitude`, `longitude`, `koordinat` (skrip `customers_new.sql`) |
| `salesman` | Master salesperson: NIK 8 digit, nama, supervisor, kode area, no HP |

### SKR: `skr_detail` dan view `skr_ringkasan`

`skr_detail` menyimpan baris mentah POD (`pod_date` bertipe TEXT). View
`skr_ringkasan` memindahkan parsing ke database:

- `pod_date` → `pod_d` (DATE, bisa difilter server-side)
- `skr_value` ("169,300") → `nilai` (NUMERIC, bisa di-SUM)
- kolom ikut tersedia: `customer_id`, `delivery_number`, `sales_office`,
  `distribution_channel`, `qty`, `nilai`, dst.

View `customers_ringkas` (dibuat di `customers_new.sql`) membaca
`customers_new` dan mengekspos hanya `customer_id` + `customer_name`
(tanpa nomor telepon) untuk kebutuhan join nama toko. Akses langsung ke
`customers_new` untuk role `authenticated` juga dibatasi per-kolom, jadi
`telephone_number` tidak bisa dibaca dari mana pun kecuali lewat service
role. Tabel `customers` lama disimpan utuh sebagai backup.

### Salesman: `salesman`

Dulu semua yang muncul di dashboard dan Tanya Midaa adalah kode
`S090091477` — tidak terbaca dan tidak bisa dicari. Tabel `salesman`
memetakan kode itu ke nama aslinya, plus supervisor dan kode area.

| Kolom | Isi |
| --- | --- |
| `nik` | 8 digit **tanpa** prefix `S` (`90091477`) — PK |
| `nama` | Nama salesperson |
| `supervisor` | Atasan/area leader |
| `kode_area` | Kode wilayah, mis. `C096`, `C09A` |
| `telepon` | Digit saja tanpa kode negara (`82171846672`) |

Kolom `nik` **bukan** sekadar `skr_detail.salesman` tanpa huruf `S`:
format SKR adalah `S` + `0` + 8 digit, sedangkan tabel ini 8 digit tanpa
nol depan. Join di view memakai regex `^S0([0-9]{8})$`.

Tabel ini tidak punya hak baca untuk `anon` (kunci anon tertanam di
bundle browser) karena `telepon` adalah PII — hanya `authenticated` yang
bisa membacanya. Nomor HP juga sengaja tidak ikut ke view `skr_ringkasan`:
nama, supervisor, dan kode area sudah cukup untuk dashboard.

`skr_ringkasan` sekarang punya kolom tambahan `salesman_nama`, `supervisor`, dan
`kode_area`. Kalau `salesman_nama` NULL, berarti NIK-nya belum terdaftar
di master — tabel dan Tanya Midaa otomatis menampilkan NIK sebagai
gantinya.

### Import harian (upsert)

Sidik jari baris = `delivery_number + pod_date + skr_base_unit + skr_sales_unit +
skr_value` (unique index). RPC `upsert_skr_detail(jsonb)` — **hanya Super
Admin dan Supervisor** (dicek ulang di dalam fungsi, bukan cuma di UI),
dipanggil dari halaman import yang sudah login:

- kombinasi sudah ada → baris ditimpa dengan nilai CSV terbaru
- kombinasi baru → baris ditambah
- baris lama yang tidak ada di CSV → dibiarkan
- seluruh batch dalam satu transaksi (gagal di tengah = tidak ada perubahan)

Role `anon` hanya diberi SELECT (baca dashboard); tidak ada policy tulis.
SQL lengkap: `supabase/sql/skr_ringkasan.sql` dan `supabase/sql/skr_upload.sql`.

---

## Struktur Proyek

```
app/
  layout.tsx            # Root layout, font Geist Mono, Toaster
  page.tsx              # Orkestrasi data + routing antar-tab
  skr/input/page.tsx    # Sub-app import CSV (login gate)
  globals.css           # Token tema, direktif Tailwind
  loading.tsx
components/
  templates/            # Layout dashboard (shell + sidebar)
  organisms/            # Tampilan per halaman + tabel + grafik
  molecules/            # Komponen reusable (StatTile, FilterToolbar, DateRangeField)
  ui/                   # shadcn/ui
  sidebar.tsx           # Navigasi, bisa dikecilkan
  search-bar.tsx        # Pencarian + filter status
hooks/
  use-theme.ts, use-keyboard-shortcuts.ts, use-page-title.ts
lib/
  format.ts             # Format rupiah, angka, tanggal, zona WIB
  service-status.ts     # Perhitungan status jadwal servis
  skr-status.ts         # Helper SKR: tanggal POD, nilai, kategori POD
  skr-analytics.ts      # Agregasi SKR: totals, ranking, tren harian, per toko
  skr-csv.ts            # Parser CSV + pemetaan header + template
  skr-csv.test.ts       # Unit test parser (Vitest)
  ban-analytics.ts      # Baca catatan ban dari uraian teks + agregasinya
  ban-analytics.test.ts # Unit test pembacaan uraian ban (Vitest)
  ai/
    schema.ts          # Deskripsi DB untuk prompt AI (server-only)
    schema-client.ts   # Saran pertanyaan (aman untuk browser)
    persona.ts         # Gaya bicara + blok konteks memori/riwayat
    memory.ts          # CRUD memori jangka panjang per user (RLS)
    user-client.ts     # Klien Supabase beridentitas user (tanpa service role)
    gemini.ts          # Pemanggilan Gemini: SQL → data → jawaban
middleware.ts           # Rewrite subdomain skr.* ke /skr/input
scripts/
  find-unused.mjs       # Audit dead-code (file & dependency tak terjangkau)
supabase/sql/           # Skrip view, RPC, chatbot & lockdown RLS (SQL Editor)
utils/
  supabase.ts           # Klien Supabase lazy + defensif (browser)
  supabase-admin.ts     # Klien service-role (server/cron saja)
```

Pola **Atomic Design** dipakai konsisten: `ui` → `molecules` → `organisms` → `templates`.

---

## Pintasan Keyboard

| Pintasan | Fungsi |
| --- | --- |
| `Ctrl` + `/` | Fokus ke kolom pencarian |
| `Alt` + `D` | Buka tab Dashboard |
| `Alt` + `M` | Buka tab Servis Rutin |
| `Alt` + `E` | Buka tab Equipment |
| `Alt` + `H` | Buka tab Histories |
| `Alt` + `S` | Buka tab SKR (Sisa Kiriman) |
| `Alt` + `P` | Buka tab Pengiriman |
| `Alt` + `B` | Buka tab Ban |
| `Alt` + `T` | Ganti tema terang/gelap |

---

## Catatan Performa

- **Stale-while-revalidate**: hasil fetch disimpan di `localStorage` (kunci `fleet-cache-v2`),
  lalu dirender seketika sambil refresh di latar belakang.
- **Selective column fetch**: hanya kolom yang dipakai UI yang diambil.
- **Memoization**: agregasi dashboard, filter, dan grafik dihitung sekali per perubahan
  dependensi (`useMemo`), bukan di setiap render.
- **Parsing di database**: filter tanggal & penjumlahan nilai SKR dikerjakan view
  `skr_ringkasan` — browser hanya menerima baris yang benar-benar ditampilkan.
- **Single source of truth**: helper format, status servis, dan analitik SKR dipusatkan
  di `lib/`, sehingga nominal rupiah dan badge status konsisten di seluruh aplikasi.

---

## Deployment

Setiap push ke `main` otomatis ter-deploy ke Vercel. Subdomain
`skr.transportbaganbatu.com` diarahkan ke project yang sama (CNAME
`cname.vercel-dns.com`) dan diteruskan ke `/skr/input` oleh middleware.

---

## Pengembang

**Audy Al Vasyah** — Transport Planner & Operations Tech

---

## Lisensi

Proyek ini bersifat privat.
