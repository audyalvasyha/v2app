-- Pengaturan aplikasi yang bisa diubah admin dari dashboard.
-- Satu baris per kunci; nilai disimpan sebagai jsonb supaya bisa menampung
-- boolean, angka, atau teks tanpa migrasi baru.

create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by text
);

-- Tabel ini hanya dibaca/ditulis lewat API ber-service-role. Tutup akses
-- langsung dari anon dan authenticated.
alter table public.app_settings enable row level security;
revoke all on public.app_settings from anon, authenticated;

-- Default: sisa hari sebelumnya tidak ditampilkan di PWA driver.
insert into public.app_settings (key, value)
values ('driver_carry_over', 'false'::jsonb)
on conflict (key) do nothing;
