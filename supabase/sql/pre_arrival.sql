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
                          ('toko_tutup', 'tidak_ada_orang', 'parkir_penuh', 'barang_ditolak',
                           'skr', 'akses_jalan', 'lainnya')),
  failure_note          text,
  -- Level toko: barang diterima tetapi ada karton retur (SKR sebagian).
  -- Status tetap 'selesai' supaya toko dihitung terantar.
  skr_partial           boolean not null default false,
  skr_note              text,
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

-- ── Migrasi: alasan level toko + SKR sebagian ────────────────
--  Tabel di atas dibuat dengan `if not exists`, jadi database lama tidak
--  ikut berubah. Blok ini menambah kolom dan memperbarui daftar alasan
--  tanpa menghapus data. Aman diulang.

alter table public.pre_arrival_tasks
  add column if not exists skr_partial boolean not null default false,
  add column if not exists skr_note    text;

alter table public.pre_arrival_tasks
  drop constraint if exists pre_arrival_tasks_failure_reason_check;

alter table public.pre_arrival_tasks
  add constraint pre_arrival_tasks_failure_reason_check
  check (failure_reason is null or failure_reason in
    ('toko_tutup', 'tidak_ada_orang', 'parkir_penuh', 'barang_ditolak',
     'skr', 'akses_jalan', 'lainnya'));

comment on column public.pre_arrival_tasks.skr_partial is
  'true = toko selesai diantar, tetapi ada karton yang diretur (SKR sebagian).';
comment on column public.pre_arrival_tasks.skr_note is
  'Catatan SKR sebagian dari driver: jumlah karton atau barang yang diretur.';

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

-- ── Jejak audit koreksi status ───────────────────────────────
--  Append-only: satu baris per koreksi admin, menyimpan status lama dan
--  baru beserta alasan wajib. Jangan pernah update/delete baris di sini.

create table if not exists public.pre_arrival_task_events (
  id           uuid primary key default gen_random_uuid(),
  task_id      uuid not null references public.pre_arrival_tasks (id) on delete cascade,
  action       text not null check (action in ('reopen')),
  from_status  text not null,
  to_status    text not null,
  reason       text not null,
  actor_id     uuid,
  actor_email  text,
  created_at   timestamptz not null default now()
);

comment on table public.pre_arrival_task_events is
  'Riwayat koreksi status task Pre Arrival oleh admin (status lama → baru + alasan).';

create index if not exists pre_arrival_task_events_task_idx
  on public.pre_arrival_task_events (task_id, created_at desc);

alter table public.pre_arrival_task_events enable row level security;
revoke all on public.pre_arrival_task_events from anon, authenticated;
grant all on public.pre_arrival_task_events to service_role;

--  Koreksi status dalam satu transaksi: update task + catat audit.
--  Status tujuan diturunkan dari bukti yang masih tersimpan, bukan dari
--  input admin, supaya task tidak bisa "loncat" ke selesai tanpa bukti.
create or replace function public.reopen_pre_arrival_task(
  p_task_id     uuid,
  p_reason      text,
  p_actor_id    uuid,
  p_actor_email text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_task record;
  v_new  text;
begin
  select * into v_task
    from public.pre_arrival_tasks
   where id = p_task_id
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'code', 'not_found');
  end if;

  if v_task.status not in ('selesai', 'gagal', 'dibatalkan') then
    return jsonb_build_object('ok', false, 'code', 'not_reopenable', 'status', v_task.status);
  end if;

  if coalesce(trim(p_reason), '') = '' then
    return jsonb_build_object('ok', false, 'code', 'reason_required');
  end if;

  v_new := case
    when v_task.proof_path is not null then 'terkirim'
    when v_task.wa_opened_at is not null then 'wa_dibuka'
    else 'belum'
  end;

  update public.pre_arrival_tasks
     set status        = v_new,
         completed_at  = null,
         failure_reason = null,
         failure_note   = null,
         updated_at    = now()
   where id = p_task_id;

  insert into public.pre_arrival_task_events
    (task_id, action, from_status, to_status, reason, actor_id, actor_email)
  values
    (p_task_id, 'reopen', v_task.status, v_new, trim(p_reason), p_actor_id,
     nullif(trim(p_actor_email), ''));

  return jsonb_build_object('ok', true, 'from_status', v_task.status, 'to_status', v_new);
end;
$$;

comment on function public.reopen_pre_arrival_task(uuid, text, uuid, text) is
  'Buka kembali task selesai/gagal/dibatalkan, dengan alasan wajib dan catatan audit.';

revoke all on function public.reopen_pre_arrival_task(uuid, text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.reopen_pre_arrival_task(uuid, text, uuid, text)
  to service_role;

-- ── Status armada (level FO / nopol) ─────────────────────────
--  Kendala mobil atau menginap berlaku untuk seluruh sisa toko pada satu
--  FO, bukan per toko. Driver tidak perlu menandai 12 kartu toko satu-satu.
--  Satu baris = satu kejadian; "Lanjut jalan" menutup baris dengan
--  active = false. Riwayat tidak dihapus.

create table if not exists public.pre_arrival_fleet_events (
  id             uuid primary key default gen_random_uuid(),
  tanggal        date not null,
  freight_order  text not null,
  nopol          text not null,
  jenis          text not null
                 check (jenis in ('kendala_armada', 'menginap')),
  alasan         text,
  note           text,
  active         boolean not null default true,
  started_at     timestamptz not null default now(),
  ended_at       timestamptz,
  created_by     text,
  created_at     timestamptz not null default now()
);

comment on table public.pre_arrival_fleet_events is
  'Kendala armada / menginap per FO per nopol. Aktif = sisa toko FO itu tertunda.';

-- Satu kejadian aktif per FO per jenis. Kendala dan menginap boleh aktif
-- bersamaan (mobil rusak lalu driver menginap).
create unique index if not exists pre_arrival_fleet_events_active_idx
  on public.pre_arrival_fleet_events (tanggal, freight_order, nopol, jenis)
  where active;

create index if not exists pre_arrival_fleet_events_nopol_idx
  on public.pre_arrival_fleet_events (nopol, active, tanggal desc);

alter table public.pre_arrival_fleet_events enable row level security;
revoke all on public.pre_arrival_fleet_events from anon, authenticated;
grant all on public.pre_arrival_fleet_events to service_role;

-- ── Bacaan untuk Tanya Midaa ─────────────────────────────────
--  Chatbot menjawab sebagai user yang login, sedangkan tabel di atas
--  sengaja hanya untuk service_role. Jadi jalur bacanya lewat satu view
--  sempit ini: tanpa nomor telepon toko, tanpa koordinat, tanpa kunci
--  bukti R2 — nomor telepon toko adalah PII dan tetap tidak boleh ikut.
--
--  View TIDAK memakai security_invoker. Kalau dipasang, RLS tabel induk
--  ikut berlaku dan user login tidak akan melihat satu baris pun. Ini
--  keputusan sadar: yang boleh membaca hanya role authenticated (sudah
--  login di dasbor), dan kolom sensitif sudah dibuang di daftar select.
--  JANGAN menambahkan phone, latitude, atau longitude ke view ini.
drop view if exists public.ai_pre_arrival;

create view public.ai_pre_arrival as
select
  t.tanggal,
  t.freight_order,
  t.nopol,
  t.driver_name,
  t.customer_id,
  t.customer_name,
  t.customer_name_master,
  t.no_delivery,
  t.urutan,
  t.status,
  -- Label Indonesia supaya model tidak perlu menghafal arti kode status,
  -- dan supaya istilahnya sama dengan yang dilihat admin di Monitor.
  case t.status
    when 'belum'      then 'Belum dikerjakan driver'
    when 'wa_dibuka'  then 'WA sudah dibuka driver'
    when 'terkirim'   then 'Bukti sudah diunggah, belum ditandai selesai'
    when 'selesai'    then 'Selesai'
    when 'gagal'      then 'Gagal'
    when 'dibatalkan' then 'Dibatalkan admin'
  end as status_label,
  t.wa_opened_at,
  t.proof_uploaded_at,
  t.completed_at,
  t.failure_reason,
  -- Alasan dalam bahasa manusia, sama dengan tombol di HP driver.
  case t.failure_reason
    when 'toko_tutup'     then 'Toko tutup'
    when 'tidak_ada_orang' then 'Tidak ada orang'
    when 'parkir_penuh'   then 'Parkir penuh / tidak bisa masuk'
    when 'barang_ditolak' then 'Barang ditolak'
    when 'skr'            then 'SKR / tolakan penuh'
    when 'akses_jalan'    then 'Akses jalan tidak bisa dilalui'
    when 'lainnya'        then 'Lainnya'
  end as failure_reason_label,
  t.failure_note,
  t.skr_partial,
  t.skr_note,
  t.name_status,
  t.updated_at,
  -- Status armada level FO: satu kendala menutup semua sisa toko FO itu.
  coalesce(f.kendala, false) as armada_kendala,
  coalesce(f.menginap, false) as armada_menginap,
  f.status_armada
from public.pre_arrival_tasks t
left join lateral (
  select
    bool_or(e.jenis = 'kendala_armada') as kendala,
    bool_or(e.jenis = 'menginap')       as menginap,
    string_agg(
      case e.jenis
        when 'kendala_armada' then 'Kendala armada'
        when 'menginap'       then 'Menginap, lanjut besok'
      end
      || coalesce(': ' || nullif(btrim(coalesce(e.alasan, e.note, '')), ''), ''),
      '; ' order by e.started_at
    ) as status_armada
  from public.pre_arrival_fleet_events e
  where e.active
    and e.tanggal = t.tanggal
    and e.freight_order = t.freight_order
    and e.nopol = t.nopol
) f on true;

comment on view public.ai_pre_arrival is
  'Bacaan Pre Arrival untuk Tanya Midaa: status kunjungan per toko tanpa nomor telepon/koordinat.';

grant select on public.ai_pre_arrival to authenticated;
revoke all on public.ai_pre_arrival from anon;

-- ── Verifikasi ───────────────────────────────────────────────
--  select count(*) from public.pre_arrival_tasks;
--  select nopol, nama, active from public.driver_profiles order by nopol;
--  select * from public.pre_arrival_task_events order by created_at desc limit 10;
--  select tanggal, customer_name, status_label from public.ai_pre_arrival
--   order by tanggal desc limit 5;
--  anon harus ditolak:
--  curl "$SUPABASE_URL/rest/v1/pre_arrival_tasks?select=id" -H "apikey: <anon>"
