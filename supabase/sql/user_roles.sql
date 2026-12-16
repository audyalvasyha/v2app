-- ═══════════════════════════════════════════════════════════════
--  user_roles — peran user aplikasi dibaca dari public.users
--
--  Tabel peran lama sudah tidak dipakai dan boleh dihapus setelah script
--  ini + auth_lockdown.sql + tasks.sql + skr_upload.sql dijalankan ulang.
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
