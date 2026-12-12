-- Beres-beres index sesuai hasil database_audit.sql.
-- Jalankan di Supabase SQL Editor.

-- 1) Index duplikat di tabel equipment.
--    equipment_equipment_id_key dan unique_equipment_code sama-sama unik pada
--    kolom equipment_id. Yang kedua tidak pernah dipakai (0 scan), sedangkan
--    yang pertama dipakai. Uniknya tetap terjaga oleh yang pertama.
drop index if exists public.unique_equipment_code;

--    Kalau error "cannot drop index ... because constraint ... requires it",
--    berarti index itu milik sebuah constraint. Pakai ini:
--    alter table public.equipment drop constraint unique_equipment_code;

-- 2) Segarkan statistik tabel yang datanya banyak berubah.
--    Perencana query jadi tidak menebak ukuran tabel.
analyze public.pre_arrival_tasks;
analyze public.skr_detail;
analyze public.customers;
analyze public.skr_ringkasan;
analyze public.traffic_history;
analyze public.maintenance_histories;

-- Yang TIDAK dihapus: index ber-scan 0 di tabel kecil (salesman_kode_area_idx,
-- tasks_delivery_idx, driver_profiles_active_idx, pre_arrival_task_events_task_idx,
-- pre_arrival_fleet_events_nopol_idx). Ukurannya 16 kB, biaya tulisnya nyaris
-- nol, dan statistiknya masih muda.

-- Index tambahan baru perlu kalau pre_arrival_tasks lewat ~50 ribu baris:
--   create index concurrently pre_arrival_tasks_driver_date_idx
--     on public.pre_arrival_tasks (driver_id, tanggal);
