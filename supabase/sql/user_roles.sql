-- ═══════════════════════════════════════════════════════════════
--  user_roles — peran user aplikasi dibaca dari public.users
--
--  Jalankan file ini LEBIH DULU sebelum auth_lockdown.sql, tasks.sql, dan
--  skr_upload.sql — ketiganya memanggil app_user_role() dari sini.
--
--  Kolom yang dipakai di public.users:
--    email     → pencocok ke email Supabase Auth
--    role      → "Super Admin"       = semua menu (termasuk Analisa)
--                "Supervisor"        = semua menu kecuali Analisa
--                "Field Koordinator" = menu operasional (sama dengan terbatas)
--    full_name → nama tampilan di sidebar & atribusi Complaint Board
--
--  Role kosong / tidak dikenal dianggap terbatas (fail-closed).
--  Aplikasi membaca role lewat server (service role) dan lewat fungsi
--  security definer di bawah, jadi tabel `users` TIDAK perlu (dan tidak
--  boleh) dibuka untuk anon/authenticated.
--
--  Aman diulang.
-- ═══════════════════════════════════════════════════════════════

-- ── Peran efektif user yang sedang login ────────────────────────
-- Satu sumber aturan peran di SQL; dipakai is_app_admin(),
-- is_task_admin(), dan upsert_skr_detail(). Nilainya sama dengan
-- AppRole di lib/roles.ts: super_admin | supervisor | field_koordinator |
-- terbatas.
create or replace function public.app_user_role()
returns text
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  -- Jangan beri nama variabel ini `email`: PL/pgSQL menganggapnya bentrok
  -- dengan kolom users.email saat query di bawah dijalankan.
  v_email text := lower(btrim(coalesce(auth.jwt() ->> 'email', '')));
  v_role  text;
begin
  if v_email = '' then
    return 'terbatas';
  end if;

  if to_regclass('public.users') is not null then
    select lower(btrim(coalesce(u.role, '')))
      into v_role
      from public.users u
     where lower(btrim(u.email)) = v_email
     limit 1;

    if found then
      return case v_role
        when 'super admin'       then 'super_admin'
        when 'supervisor'        then 'supervisor'
        when 'field koordinator' then 'field_koordinator'
        else 'terbatas'
      end;
    end if;
  end if;

  -- Baris peran tidak ada: admin utama tetap Super Admin saat migrasi.
  return case
    when v_email = lower('audyal.vasyah@pekanbaru-dr.com') then 'super_admin'
    else 'terbatas'
  end;
end;
$$;

revoke all on function public.app_user_role() from public, anon;
grant execute on function public.app_user_role() to authenticated;

-- ── Nama tampilan lintas user untuk atribusi komplain ───────────
-- Hanya mengembalikan email + nama, bukan role atau kolom lain.
create or replace function public.app_user_names()
returns table (email text, display_name text)
language sql
security definer
set search_path = public
as $$
  select lower(btrim(u.email)) as email,
         coalesce(
           nullif(btrim(u.full_name), ''),
           split_part(lower(btrim(u.email)), '@', 1)
         ) as display_name
  from public.users u
  where coalesce(btrim(u.email), '') <> ''
$$;

revoke all on function public.app_user_names() from public, anon;
grant execute on function public.app_user_names() to authenticated;

-- ═══════════════════════════════════════════════════════════════
--  Verifikasi
--    select email, role, full_name from public.users order by role, email;
--    select * from public.app_user_names() limit 5;
--
--  Setelah script lain dijalankan, tabel peran lama boleh dihapus manual
--  lewat Supabase Dashboard → Table Editor.
-- ═══════════════════════════════════════════════════════════════
