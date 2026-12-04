-- ═══════════════════════════════════════════════════════════════
--  traffic_history — snapshot kondisi lalu lintas per rute per jam
--
--  DIISI OLEH: server (route /api/traffic) memakai klien
--  SUPABASE_SERVICE_ROLE_KEY — tulisan TIDAK bisa dilakukan dari
--  browser (tidak ada grant insert untuk anon/authenticated).
--
--  DIBACA OLEH: endpoint /api/traffic/history — SELECT untuk
--  anon + authenticated (data bukan rahasia: rasio kepadatan per jam).
--
--  Jika script ini BELUM dijalankan: fitur historis & jadwal berangkat
--  ideal di menu Traffic tidak muncul (degradasi diam-diam), sisanya
--  berjalan normal — pola yang sama dengan ai_memory.sql.
--
--  Jalankan sekali di Supabase SQL Editor. Aman diulang.
-- ═══════════════════════════════════════════════════════════════

create table if not exists public.traffic_history (
  -- 'kec-bangko', 'kec-tanah-putih', dst. — id dari lib/weather.ts
  location_id     text        not null,
  -- 'YYYY-MM-DD"T"HH' dalam WIB (Asia/Jakarta) — satu snapshot per jam.
  -- PK gabungan membuat insert berulang pada jam yang sama diabaikan,
  -- jadi tidak bisa tumpuk data walau endpoint dipukul tiap menit.
  observed_hour   text        not null,
  level           text        not null, -- good | warning | critical | unknown
  source          text        not null, -- live | estimated
  current_speed   numeric     not null,
  free_flow_speed numeric     not null,
  -- rasio current/free — 1 = sekencang biasa, kecil = padat.
  -- Simpan terpisah supaya pola per jam bisa dirata-rata tanpa join.
  ratio           numeric     not null check (ratio >= 0 and ratio <= 1),
  observed_at     timestamptz not null default now(),

  primary key (location_id, observed_hour)
);

create index if not exists traffic_history_observed_idx
  on public.traffic_history (observed_at desc);

-- ── RLS ──────────────────────────────────────────────────────────
--  RLS nyala + TANPA policy tulis = default-deny untuk semua role
--  kecuali service_role (bypass RLS). Hanya SELECT yang di-grant.
alter table public.traffic_history enable row level security;

revoke all on public.traffic_history from anon;
revoke all on public.traffic_history from authenticated;

-- Hanya user login. Halaman Lalu Lintas ada di balik gerbang login, jadi
-- anon tidak butuh akses ke tabel ini.
grant select on public.traffic_history to authenticated;

-- Server (service_role) membaca tabel ini lewat fungsi agregasi di bawah,
-- dan fungsi itu SECURITY INVOKER — hak tabel pemanggilnya ikut dipakai.
-- Eksplisit, supaya tidak bergantung pada default privilege proyek.
grant select on public.traffic_history to service_role;

-- ── Retensi ──────────────────────────────────────────────────────
--  Pola per jam cukup dihitung dari 30 hari terakhir (UI memakai
--  14 hari). Hapus manual berikut boleh dijalankan sekali sebulan:
--
--  delete from public.traffic_history where observed_at < now() - interval '30 days';

-- ═══════════════════════════════════════════════════════════════
--  Fungsi agregasi pola — dipanggil /api/traffic/history via RPC.
--  SECURITY INVOKER (bukan definer): fungsi ini hanya bisa membaca baris
--  yang boleh dibaca pemanggilnya. Di aplikasi pemanggilnya adalah klien
--  service-role di server (lib/traffic-history.ts → getSupabaseAdmin),
--  yang melewati RLS — itu sebabnya service_role butuh grant SELECT pada
--  tabel di atas dan EXECUTE pada fungsi di bawah. Kalau nanti ada yang
--  memanggil RPC ini dengan JWT user (role authenticated), hasilnya kosong:
--  RLS di atas menyala tanpa policy SELECT.
-- ═══════════════════════════════════════════════════════════════

-- Pola rata-rata per jam WIB (0–23) dari 30 hari terakhir.
create or replace function public.traffic_hourly_pattern(p_location text)
returns table (hour int, avg_ratio numeric, samples bigint)
language sql stable
as $$
  select
    (split_part(t.observed_hour, 'T', 2))::int as hour,
    round(avg(t.ratio)::numeric, 3)           as avg_ratio,
    count(*)::bigint                          as samples
  from public.traffic_history t
  where t.location_id = p_location
    and t.observed_at >= now() - interval '30 days'
  group by 1
  order by 1;
$$;

-- Rata-rata per hari (maks 14 hari ke belakang) untuk chart trend.
create or replace function public.traffic_daily_pattern(p_location text)
returns table (date text, avg_ratio numeric, samples bigint)
language sql stable
as $$
  select
    split_part(t.observed_hour, 'T', 1) as date,
    round(avg(t.ratio)::numeric, 3)     as avg_ratio,
    count(*)::bigint                    as samples
  from public.traffic_history t
  where t.location_id = p_location
    and t.observed_at >= now() - interval '14 days'
  group by 1
  order by 1;
$$;

-- Hak execute: HANYA authenticated dan service_role. Mencabut dari anon
-- saja tidak cukup — Postgres memberi EXECUTE ke role PUBLIC untuk setiap
-- fungsi baru, dan anon anggota PUBLIC. service_role wajib disebut ulang:
-- /api/traffic/history memakainya untuk grafik pola, dan tanpa grant ini
-- halaman Lalu Lintas kehilangan grafiknya tanpa pesan error.
revoke all on function public.traffic_hourly_pattern(text) from public, anon;
revoke all on function public.traffic_daily_pattern(text)  from public, anon;

grant execute on function public.traffic_hourly_pattern(text) to authenticated, service_role;
grant execute on function public.traffic_daily_pattern(text)  to authenticated, service_role;

-- ═══════════════════════════════════════════════════════════════
--  Verifikasi
--  1) insert dari anon HARUS ditolak:
--     curl -X POST "$SUPABASE_URL/rest/v1/traffic_history" \
--       -H "apikey: <anon-key>" -H "Prefer: return=minimal" \
--       -H "Content-Type: application/json" \
--       -d '{"location_id":"x","observed_hour":"x","level":"good","source":"estimated","current_speed":1,"free_flow_speed":1,"ratio":1}'
--     → 42501 (permission denied)
--
--  2) Fungsi agregasi HARUS ditolak untuk anon:
--     curl "$SUPABASE_URL/rest/v1/rpc/traffic_hourly_pattern" \
--       -H "apikey: <anon-key>" \
--       -H "Content-Type: application/json" \
--       -d '{"p_location":"kec-bangko"}'
--     → 401/42501 (permission denied for function)
--
--  3) Halaman Lalu Lintas tetap menampilkan grafik pola saat login:
--     GET /api/traffic/history?locations=kec-bangko
--     → 200 dan available=true (route memakai service_role, bukan anon).
-- ═══════════════════════════════════════════════════════════════
