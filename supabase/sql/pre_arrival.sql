-- ═══════════════════════════════════════════════════════════════
--  Pre Arrival Alert (H-30) — driver task & proof
--
--  Alur:
--    admin import CSV harian → task per nopol/toko
--    driver login (nopol + PIN) → buka WA → upload screenshot
--    driver selesai/gagal → admin monitor
--
--  Tabel ini TIDAK dibaca langsung dari browser:
--    - halaman admin memakai API server + Supabase Auth admin
--    - halaman driver memakai API server + cookie sesi driver
--    - nomor telepon toko adalah PII; jangan pernah grant ke anon
--      atau authenticated.
--
--  Jalankan di Supabase SQL Editor. Aman diulang.
-- ═══════════════════════════════════════════════════════════════

-- ── Driver & sesi ─────────────────────────────────────────────

create table if not exists public.driver_profiles (
  id              uuid primary key default gen_random_uuid(),
  nama            text not null,
  nopol           text not null unique,
  pin_hash        text not null,
  active          boolean not null default true,
  failed_attempts integer not null default 0,
  locked_until    timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

comment on table public.driver_profiles is
  'Akun driver PWA Pre Arrival. Login memakai nopol + PIN; PIN disimpan sebagai hash scrypt.';
comment on column public.driver_profiles.nopol is
  'Nopol ternormalisasi (huruf besar, tanpa spasi/tanda baca), mis. B9050SXV. Unik: satu driver per nopol.';

create index if not exists driver_profiles_active_idx
  on public.driver_profiles (active);

create table if not exists public.driver_sessions (
  id          uuid primary key default gen_random_uuid(),
  driver_id   uuid not null references public.driver_profiles (id) on delete cascade,
  token_hash  text not null unique,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now(),
  revoked_at  timestamptz
);

comment on table public.driver_sessions is
  'Sesi cookie driver. Yang disimpan hanya SHA-256 token; token asli ada di cookie HttpOnly.';

create index if not exists driver_sessions_driver_idx
  on public.driver_sessions (driver_id, expires_at);

-- ── Task harian ───────────────────────────────────────────────

create table if not exists public.pre_arrival_tasks (
  id                    uuid primary key default gen_random_uuid(),
  tanggal               date not null,
  freight_order         text not null,
  nopol                 text not null,
  driver_id             uuid references public.driver_profiles (id) on delete set null,
  driver_name           text,
  customer_id           text not null,
  -- Nama dari CSV (bisa beda dengan master) — disimpan untuk audit.
  customer_name         text not null,
  customer_name_master  text not null,
  name_status           text not null default 'ok'
                        check (name_status in ('ok', 'beda')),
  latitude              double precision,
  longitude             double precision,
  -- Snapshot nomor saat import; perubahan master tidak mengubah histori.
  phone                 text,
  phone_status          text not null default 'ok'
                        check (phone_status in ('ok', 'invalid')),
  no_delivery           text[] not null default '{}',
  urutan                integer not null default 0,
  status                text not null default 'belum'
                        check (status in ('belum', 'wa_dibuka', 'terkirim', 'selesai', 'gagal', 'dibatalkan')),
  wa_opened_at          timestamptz,
  proof_path            text,
  proof_uploaded_at     timestamptz,
  completed_at          timestamptz,
  failure_reason        text
                        check (failure_reason is null or failure_reason in
                          ('toko_tutup', 'tidak_ada_orang', 'parkir_penuh', 'barang_ditolak', 'lainnya')),
  failure_note          text,
  reviewed_at           timestamptz,
  reviewed_by           uuid,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),

  constraint pre_arrival_tasks_latitude_rentang
    check (latitude is null or latitude between -90 and 90),
  constraint pre_arrival_tasks_longitude_rentang
    check (longitude is null or longitude between -180 and 180),

  -- Satu toko per FO per nopol per hari. Kalau satu toko punya beberapa
  -- no_delivery di FO yang sama, DO-nya digabung di kolom no_delivery.
  constraint pre_arrival_tasks_key
    unique (tanggal, freight_order, nopol, customer_id)
);

comment on table public.pre_arrival_tasks is
  'Task Pre Arrival harian: satu baris per toko per freight order per nopol.';
comment on column public.pre_arrival_tasks.name_status is
  'ok = nama CSV cocok dengan customers_new; beda = perlu verifikasi admin sebelum muncul di HP driver.';
comment on column public.pre_arrival_tasks.no_delivery is
  'Daftar nomor delivery/DO untuk toko ini pada FO tersebut.';
comment on column public.pre_arrival_tasks.proof_path is
  'Object key R2 (prefix pre-arrival/...). Bucket privat; akses lewat presigned GET.';

create index if not exists pre_arrival_tasks_date_driver_idx
  on public.pre_arrival_tasks (tanggal, driver_id, urutan);
create index if not exists pre_arrival_tasks_date_status_idx
  on public.pre_arrival_tasks (tanggal, status);
create index if not exists pre_arrival_tasks_nopol_date_idx
  on public.pre_arrival_tasks (nopol, tanggal);

-- ── RLS: service role only ────────────────────────────────────
--  API admin & driver sama-sama server-side. Browser tidak pernah
--  memegang service role; jangan buat policy baca untuk anon/authenticated.

alter table public.driver_profiles   enable row level security;
alter table public.driver_sessions   enable row level security;
alter table public.pre_arrival_tasks enable row level security;

revoke all on public.driver_profiles   from anon, authenticated;
revoke all on public.driver_sessions   from anon, authenticated;
revoke all on public.pre_arrival_tasks from anon, authenticated;

-- Supabase memberi service_role hak lewat default privileges, tetapi grant
-- eksplisit ini membuat tabel baru tetap bisa dipakai walau default privilege
-- project berubah.
grant all on public.driver_profiles   to service_role;
grant all on public.driver_sessions   to service_role;
grant all on public.pre_arrival_tasks to service_role;

-- ── Bulk upsert dari API import ──────────────────────────────
--  Re-import tanggal/FO yang sama tidak boleh mereset task yang sudah
--  dikirim/dikerjakan. Hanya task yang masih 'belum'/'wa_dibuka' yang
--  boleh diperbarui (urutan, DO, nomor, nama).
create or replace function public.import_pre_arrival_tasks(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r           jsonb;
  v_upserted  integer := 0;
  v_skipped   integer := 0;
begin
  for r in select * from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb))
  loop
    insert into public.pre_arrival_tasks (
      tanggal, freight_order, nopol, driver_id, driver_name,
      customer_id, customer_name, customer_name_master, name_status,
      latitude, longitude, phone, phone_status, no_delivery, urutan
    ) values (
      (r->>'tanggal')::date,
      r->>'freight_order',
      r->>'nopol',
      nullif(r->>'driver_id', '')::uuid,
      nullif(r->>'driver_name', ''),
      r->>'customer_id',
      r->>'customer_name',
      r->>'customer_name_master',
      coalesce(r->>'name_status', 'ok'),
      nullif(r->>'latitude', '')::double precision,
      nullif(r->>'longitude', '')::double precision,
      nullif(r->>'phone', ''),
      coalesce(r->>'phone_status', 'ok'),
      coalesce(
        array(select jsonb_array_elements_text(coalesce(r->'no_delivery', '[]'::jsonb))),
        '{}'::text[]
      ),
      coalesce((r->>'urutan')::integer, 0)
    )
    on conflict on constraint pre_arrival_tasks_key do update
      set urutan               = excluded.urutan,
          no_delivery          = excluded.no_delivery,
          customer_name        = excluded.customer_name,
          customer_name_master = excluded.customer_name_master,
          name_status          = excluded.name_status,
          phone                = excluded.phone,
          phone_status         = excluded.phone_status,
          latitude             = excluded.latitude,
          longitude            = excluded.longitude,
          driver_id            = excluded.driver_id,
          driver_name          = excluded.driver_name,
          updated_at           = now()
      where public.pre_arrival_tasks.status in ('belum', 'wa_dibuka');

    if found then
      v_upserted := v_upserted + 1;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  return jsonb_build_object('upserted', v_upserted, 'skipped', v_skipped);
end;
$$;

comment on function public.import_pre_arrival_tasks(jsonb) is
  'Upsert batch task Pre Arrival dari API admin. Task yang sudah terkirim/selesai tidak direset.';

revoke all on function public.import_pre_arrival_tasks(jsonb) from public, anon, authenticated;
grant execute on function public.import_pre_arrival_tasks(jsonb) to service_role;

-- ── Verifikasi ───────────────────────────────────────────────
--  select count(*) from public.pre_arrival_tasks;
--  select nopol, nama, active from public.driver_profiles order by nopol;
--  anon harus ditolak:
--  curl "$SUPABASE_URL/rest/v1/pre_arrival_tasks?select=id" -H "apikey: <anon>"
