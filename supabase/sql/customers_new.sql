-- ═══════════════════════════════════════════════════════════════
--  customers_new — tabel customer aktif (format master baru)
--
--  Tabel `customers` LAMA TIDAK DISENTUH: isinya tetap utuh sebagai
--  backup. Aplikasi tidak lagi membacanya. Satu-satunya jalur baca
--  dashboard adalah view `customers_ringkas`, dan view itu sekarang
--  membaca `customers_new` — jadi tidak ada komponen app yang perlu
--  diubah.
--
--  Jalankan di Supabase SQL Editor SEBELUM skr_ringkasan.sql.
--  Aman diulang (idempoten).
--
--  PEMETAAN MASTER BARU → TABEL
--    customer id        → old_sold_to_party  (kode lama, 6 digit)
--    new_sold_to_party  → customer_id        (PK, 9 digit, dipakai
--                                             join nama toko di SKR)
--    nama toko          → customer_name
--    telephone_number   → telephone_number
--    latitude           → latitude
--    longitude          → longitude
--    koordinat          → koordinat
--
--  ISI AWAL
--    Kalau customers_new masih kosong, baris dari tabel customers lama
--    disalin (id, nama, telepon) supaya dashboard tidak kehilangan nama
--    toko sebelum master baru diimpor. Setelah impor, script ini tidak
--    menyalin ulang karena tabel sudah terisi — jadi menjalankannya lagi
--    tidak akan memunculkan customer lama yang sudah diganti.
-- ═══════════════════════════════════════════════════════════════

create table if not exists public.customers_new (
  customer_id       text primary key,
  customer_name     text,
  -- Kode "sold to party" dari sistem lama — di master baru kolomnya
  -- bernama "customer id". TEXT supaya kode berhuruf dan nol di depan
  -- tidak hilang.
  old_sold_to_party text,
  telephone_number  text,
  latitude          double precision,
  longitude         double precision,
  -- Teks apa adanya dari sumber lama / Google Maps ("lat,long").
  -- Tidak dihitung otomatis supaya nilai asli tetap tersimpan.
  koordinat         text,
  created_at        timestamptz not null default now(),

  -- Tanpa pagar ini, lat/lon yang tertukar (mis. latitude = 100.44)
  -- masuk diam-diam dan peta menampilkan titik di tempat yang salah.
  constraint customers_new_latitude_rentang
    check (latitude is null or latitude between -90 and 90),
  constraint customers_new_longitude_rentang
    check (longitude is null or longitude between -180 and 180)
);

comment on table public.customers_new is
  'Master customer aktif (format baru). Dibaca dashboard lewat view customers_ringkas. Tabel customers lama hanya backup.';
comment on table public.customers is
  'BACKUP tabel customer lama. Tidak dibaca aplikasi sejak customers_new dibuat; jangan dihapus.';
comment on column public.customers_new.old_sold_to_party is
  'Kode sold-to-party dari sistem lama (kolom "customer id" pada master baru). TEXT supaya kode berhuruf dan nol di depan tidak hilang.';
comment on column public.customers_new.latitude is
  'Lintang lokasi toko, derajat desimal WGS84 (-90 s/d 90). Contoh: 1.53252.';
comment on column public.customers_new.longitude is
  'Bujur lokasi toko, derajat desimal WGS84 (-180 s/d 180). Contoh: 100.834658.';
comment on column public.customers_new.koordinat is
  'Koordinat teks apa adanya dari sumber lama/Google Maps, biasanya "latitude,longitude". Tidak dihitung otomatis; hitungan memakai kolom latitude & longitude.';

-- Index pencocokan kode lama saat impor/penelusuran. Tidak UNIQUE:
-- data lama sering datang dengan kode ganda.
create index if not exists customers_new_old_sold_to_party_idx
  on public.customers_new (old_sold_to_party);

-- ── Isi awal dari tabel backup ─────────────────────────────────
--  Hanya jalan saat tabel masih kosong. Impor master baru harus
--  dilakukan setelahnya (delete + import), dan tabel customers lama
--  TIDAK ikut diubah.
do $$
begin
  if not exists (select 1 from public.customers_new) then
    insert into public.customers_new (customer_id, customer_name, telephone_number)
    select customer_id, customer_name, telephone_number
      from public.customers
     where customer_id is not null;
  end if;
end $$;

-- ── Hak akses ──────────────────────────────────────────────────
--  Pola yang sama dengan customers di auth_lockdown.sql: tabel ini
--  memuat nomor telepon (PII), jadi role `anon` — yang kuncinya
--  tertanam di bundle browser — tidak boleh membacanya langsung.
--  `authenticated` hanya diberi dua kolom non-PII. Dashboard tetap
--  dapat nama toko lewat view customers_ringkas (hak pemilik view).
alter table public.customers_new enable row level security;

revoke all on public.customers_new from anon, authenticated;

drop policy if exists "authenticated_baca_customers_new" on public.customers_new;
create policy "authenticated_baca_customers_new"
  on public.customers_new for select to authenticated using (true);

grant select (customer_id, customer_name)
  on public.customers_new
  to authenticated;

-- ── View yang dibaca aplikasi ──────────────────────────────────
--  Definisi yang sama juga ada di skr_ringkasan.sql supaya script itu
--  tidak mengembalikan view ke tabel lama saat dijalankan ulang.
drop view if exists public.customers_ringkas;

create view public.customers_ringkas as
select
  customer_id,
  customer_name
from public.customers_new;

-- HANYA authenticated: kunci anon ada di bundle browser, jadi grant ke anon
-- = daftar customer bisa ditarik tanpa login. Skrip ini pernah membuka lagi
-- jalur yang sudah ditutup auth_lockdown.sql saat dijalankan ulang.
revoke all on public.customers_ringkas from anon;
grant select on public.customers_ringkas to authenticated;

-- ── Verifikasi ─────────────────────────────────────────────────
--  Harus 7 kolom (customer_id, customer_name, old_sold_to_party,
--  telephone_number, latitude, longitude, koordinat, created_at):
--
--  select column_name, data_type
--    from information_schema.columns
--   where table_schema = 'public' and table_name = 'customers_new'
--   order by ordinal_position;
--
--  Backup lama tidak berubah, tabel aktif terisi:
--    select count(*) from public.customers;      -- backup
--    select count(*) from public.customers_new;  -- aktif
--
--  View harus mengembalikan baris:
--    select * from public.customers_ringkas limit 3;
--
--  Uji pagar (harus DITOLAK):
--    update public.customers_new set latitude = 120 where customer_id = '110171073';
--    update public.customers_new set longitude = 200 where customer_id = '110171073';
--
--  Saat master baru diimpor (replace total):
--    - CSV sudah bersih (desimal titik, customer_id unik):
--        delete from public.customers_new;
--        lalu import CSV lewat Table Editor.
--    - CSV masih memakai koma desimal / ada customer_id ganda:
--        JANGAN impor langsung ke tabel ini — pakai customers_import.sql
--        (panggung TEXT + promote_customers_import()).
--  Tabel public.customers lama TIDAK ikut dihapus.
