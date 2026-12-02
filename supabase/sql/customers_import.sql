-- ═══════════════════════════════════════════════════════════════
--  customers_import — panggung sementara untuk CSV master customer
--
--  MASALAH YANG DISELESAIKAN
--    File ekspor Excel memakai koma desimal ("1,74816") dan sering
--    berisi customer_id yang sama lebih dari sekali. Kalau diimpor
--    langsung ke customers_new:
--      - ERROR 22P02: invalid input syntax for type double precision
--      - duplicate key value violates unique constraint customers_new_pkey
--    Di panggung ini semua kolom TEXT, jadi CSV masuk apa adanya;
--    konversi angka + dedup dilakukan setelahnya lewat SQL.
--
--  ALUR
--    1. Jalankan script ini (sekali; aman diulang).
--    2. Table Editor → customers_import → Add data → Upload CSV.
--       Header CSV:
--         customer_id, customer_name, old_sold_to_party,
--         telephone_number, latitude, longitude, koordinat
--       (row_no terisi otomatis — jangan dimasukkan ke CSV)
--    3. Jalankan: select public.promote_customers_import();
--    4. Periksa hasilnya, lalu drop table public.customers_import.
--
--  Kalau mau upload ulang CSV-nya:
--    truncate public.customers_import;
--
--  Cek status kapan saja:
--    select
--      (select count(*) from public.customers_import) as baris_staging,
--      (select count(*) from public.customers_new)    as baris_aktif,
--      (select count(*) from public.customers)        as baris_backup;
-- ═══════════════════════════════════════════════════════════════

create table if not exists public.customers_import (
  -- Urutan baris CSV. Dipakai untuk memilih baris TERAKHIR saat
  -- customer_id ganda (baris terakhir dianggap yang paling baru).
  row_no            bigserial primary key,
  customer_id       text,
  customer_name     text,
  old_sold_to_party text,
  telephone_number  text,
  -- Sengaja TEXT: CSV masih memakai koma desimal.
  latitude          text,
  longitude         text,
  koordinat         text
);

comment on table public.customers_import is
  'Panggung import CSV customer (semua kolom TEXT). Diisi lewat Table Editor, lalu dibersihkan/didedup oleh promote_customers_import().';

-- Tidak ada akses dari browser/PostgREST. Hanya SQL Editor (postgres).
alter table public.customers_import enable row level security;
revoke all on public.customers_import from anon, authenticated;

-- ── Cek sebelum promote ────────────────────────────────────────
--  Jalankan manual di SQL Editor:
--
--  select
--    count(*) filter (where nullif(btrim(customer_id), '') is null) as tanpa_id,
--    count(*) filter (where nullif(btrim(latitude), '') is not null
--                       and btrim(latitude) !~ '^-?[0-9]+([.,][0-9]+)?$') as lat_bukan_angka,
--    count(*) filter (where nullif(btrim(longitude), '') is not null
--                       and btrim(longitude) !~ '^-?[0-9]+([.,][0-9]+)?$') as lon_bukan_angka
--  from public.customers_import;
--
--  Lihat customer_id ganda dan apakah datanya berbeda:
--  select customer_id, count(*) as baris,
--         count(distinct (customer_name, old_sold_to_party, telephone_number,
--                         latitude, longitude, koordinat)) as variasi
--    from public.customers_import
--   group by 1 having count(*) > 1
--   order by baris desc;

-- ── Promote: staging → customers_new ───────────────────────────
create or replace function public.promote_customers_import()
returns jsonb
language plpgsql
set search_path = public
as $$
declare
  v_rows     bigint;
  v_dupes    bigint;
  v_no_id    bigint;
  v_bad_lat  bigint;
  v_bad_lon  bigint;
  v_inserted bigint;
begin
  select count(*) into v_rows from public.customers_import;
  if v_rows = 0 then
    raise exception 'customers_import kosong — upload CSV dulu lewat Table Editor';
  end if;

  select count(*) into v_no_id
    from public.customers_import
   where nullif(btrim(customer_id), '') is null;

  -- CASE dipakai supaya cast tidak pernah dieksekusi untuk teks yang
  -- bukan angka (Postgres tidak menjamin short-circuit pada AND/OR).
  select count(*) into v_bad_lat
    from public.customers_import
   where nullif(btrim(latitude), '') is not null
     and (
       btrim(latitude) !~ '^-?[0-9]+([.,][0-9]+)?$'
       or (
         case
           when btrim(latitude) ~ '^-?[0-9]+([.,][0-9]+)?$'
           then replace(btrim(latitude), ',', '.')::double precision
         end
       ) not between -90 and 90
     );

  select count(*) into v_bad_lon
    from public.customers_import
   where nullif(btrim(longitude), '') is not null
     and (
       btrim(longitude) !~ '^-?[0-9]+([.,][0-9]+)?$'
       or (
         case
           when btrim(longitude) ~ '^-?[0-9]+([.,][0-9]+)?$'
           then replace(btrim(longitude), ',', '.')::double precision
         end
       ) not between -180 and 180
     );

  select count(*) into v_dupes
    from (
      select btrim(customer_id)
        from public.customers_import
       where nullif(btrim(customer_id), '') is not null
       group by 1
      having count(*) > 1
    ) d;

  -- Replace total: customers_new dikosongkan dulu, lalu diisi CSV.
  -- Tabel customers lama (backup) tidak disentuh. Kalau insert gagal,
  -- seluruh fungsi rollback — customers_new tidak ditinggal kosong.
  delete from public.customers_new;

  insert into public.customers_new (
    customer_id, customer_name, old_sold_to_party, telephone_number,
    latitude, longitude, koordinat
  )
  select distinct on (btrim(customer_id))
    btrim(customer_id),
    nullif(btrim(customer_name), ''),
    nullif(btrim(old_sold_to_party), ''),
    nullif(btrim(telephone_number), ''),
    -- Koordinat rusak / di luar rentang tidak menggagalkan import;
    -- nilainya dikosongkan dan jumlahnya dilaporkan di hasil fungsi.
    case
      when btrim(latitude) !~ '^-?[0-9]+([.,][0-9]+)?$' then null
      when replace(btrim(latitude), ',', '.')::double precision between -90 and 90
        then replace(btrim(latitude), ',', '.')::double precision
      else null
    end,
    case
      when btrim(longitude) !~ '^-?[0-9]+([.,][0-9]+)?$' then null
      when replace(btrim(longitude), ',', '.')::double precision between -180 and 180
        then replace(btrim(longitude), ',', '.')::double precision
      else null
    end,
    nullif(btrim(koordinat), '')
  from public.customers_import
  where nullif(btrim(customer_id), '') is not null
  -- DISTINCT ON mengambil satu baris per customer_id; urutannya membuat
  -- baris terakhir (row_no terbesar) yang menang kalau ada duplikat.
  order by btrim(customer_id), row_no desc;

  get diagnostics v_inserted = row_count;

  -- Jangan pernah mengosongkan customers_new secara diam-diam.
  if v_inserted = 0 then
    raise exception 'Tidak ada baris valid (customer_id kosong semua) — customers_new tidak diubah';
  end if;

  return jsonb_build_object(
    'baris_csv', v_rows,
    'tanpa_customer_id', v_no_id,
    'customer_id_ganda', v_dupes,
    'lat_dibuang', v_bad_lat,
    'lon_dibuang', v_bad_lon,
    'baris_diimpor', v_inserted
  );
end $$;

-- Fungsi ini menulis ke customers_new — jangan bisa dipanggil dari
-- browser/PostgREST. Hanya SQL Editor (postgres) yang boleh.
revoke all on function public.promote_customers_import() from public, anon, authenticated;

-- ── Verifikasi setelah promote ─────────────────────────────────
--  select public.promote_customers_import();
--  select count(*) from public.customers_new;
--  select * from public.customers_ringkas limit 5;
--  select count(*) from public.customers;  -- backup, harus tetap
--
--  Setelah yakin, panggung boleh dihapus:
--    drop table public.customers_import;
